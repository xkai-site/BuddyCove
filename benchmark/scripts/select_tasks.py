#!/usr/bin/env python3
"""从仓库根只读运行。默认输出全量定位、固定候选池、复制组与延续候选（ID/行号）。
--index SID 输出分支/消息/工具结果关联位置；--peek SID 行... 仅在语义复核时使用，
只输出用户/助手文本的短脱敏片段，不输出条目对象、工具参数、结果正文或路径。
"""
import argparse
import collections as C
import datetime as D
import itertools
import hashlib
import math
from pathlib import Path
import re
import sys

ROOT = Path('data/sessions')
UUID = r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
ID = re.compile(rf'(?:[0-9a-f]{{8}}|{UUID})\Z')
CALL_ID = re.compile(r'(?:call_|toolu_|tooluse_|fc_)[a-zA-Z0-9_-]{4,100}(?:\|fc_[a-zA-Z0-9_-]{4,100})?\Z')
MARK = {
    'COR': r'而不是|不是.{0,24}(?:是|要)|不对|搞错|误解|我的意思|我说的是|我问的是|我没让|不应该|重新理解|改回来|\bI meant\b|\bnot what\b',
    'LIM': r'只[是需要做看改允许输出能读用]|仅[仅需限做使用]|不要|先别|不用|不能|不需要|别再|保持|不要动|禁止|\bonly\b|\bdo not\b|\bdon.t\b',
    'ACC': r'验收|通过.{0,8}测试|测[试一]|验证|复核|跑[一下个]|确认|确保|核对|如何判断|应该.{0,20}(?:显示|支持|输出|返回)|\bverify\b|\btests?\b|\bcheck\b',
    'ADD': r'另外|顺便|也[要需要把将]|加[一上个]|补充|除此之外|还[要需要有应想得]|同时|以及|\balso\b|\bin addition\b',
    'SWT': r'接下来|下一[个步]|换[个一]|新[的问任务]|[另其]一个[问任]|再看[个一另]|先不|先暂停|\b(?:next|another|switch)\b',
    'CON': r'继续|上[个一][次条步轮]|刚才|之前|上述|前面|沿用|接着|还记得|前[次一]|未完成|\bcontinue\b|\bprevious\b|\bresume\b',
}
MARK = {k: re.compile(v, re.I) for k, v in MARK.items()}
HINTS = ('compaction', 'context_edit', 'custom_message', 'session_info')
PLAN_EVENTS = {'plannotator-framing', 'plannotator-context', 'plannotator-complete', 'plannotator-execute'}
ROLE = {'user', 'assistant', 'toolResult', 'system', 'bashExecution'}
KNOWN_TOOLS = {'read', 'bash', 'edit', 'write', 'grep', 'find', 'ls', 'subagent', 'subagent_supervisor',
               'workflow', 'plannotator_mark_done', 'contact_supervisor', 'search', 'web_search'}
omit_fences = re.compile(r'```[\s\S]*?(?:```|\Z)|~~~[\s\S]*?(?:~~~|\Z)')


def safeid(x):
    return x if isinstance(x, str) and ID.fullmatch(x) else '?'


def callid(x):
    return x if isinstance(x, str) and (CALL_ID.fullmatch(x) or ID.fullmatch(x)) else '?'


def text(m):
    c = m.get('content', [])
    if isinstance(c, str):
        return c
    return '\n'.join(x.get('text', '') for x in c if isinstance(x, dict) and x.get('type') == 'text'
                     and isinstance(x.get('text'), str)) if isinstance(c, list) else ''


def clean(t):
    t = omit_fences.sub(' ', t)
    t = re.sub(r'`[^`\n]+`', ' ', t)
    t = re.sub(r'\S*(?:[/\\@]|\.[A-Za-z]{1,8}\b)\S*', ' ', t)
    t = re.sub(r'<[^>\n]*>', ' ', t)
    return t[:16000]


def words(t):
    t = clean(t).lower()
    out = {x for x in re.findall(r'\b[a-z][a-z0-9_-]{2,}\b', t) if x not in STOP}
    for seq in re.findall(r'[\u4e00-\u9fff]{2,}', t):
        out.update(seq[i:i+2] for i in range(len(seq)-1))
    return out


STOP = set('the and there this that for you your not these those any from have with are was were has this then can just been will should what how'.split())
SAFE_WORDS = set(('read write edit search test tests verify review finding findings issue issues bug bugs todo plan execute '
                  'task session benchmark harness agent subagent tool code result context docs config status model '
                  'reproduce mock fix fixed done failure error state api server frontend backend client database '
                  'workflow shell bash commit diff branch git build check user assistant input output validation '
                  'extension extensions notification permission prompt template design performance cache browser '
                  'readme html css markdown json jsonl request response trace snapshot page message list table '
                  'typescript python javascript go yes no try default continue only before after another next').split())
RISK = re.compile(r'密钥|密码|令牌|凭据|攻击|载荷|漏洞|绕过|secret|token|password|private.key|credential|exploit|payload|vulnerab|\.env', re.I)


def snippets(t):
    # 只保留短自然语言句段中的汉字和常用非专有词；主动排除疑似操作敏感句。
    t = omit_fences.sub(' ', t)
    bits = []
    for s in re.split(r'[。！？!?；;\n]+', t):
        if RISK.search(s) or re.search(r'(?i)\b(?:curl|ssh|wget|chmod|sudo|export|select|insert)\b|=>|:=|::|[{}<>=]', s):
            continue
        s = clean(s)
        s = re.sub(r'[「『“”」』\"\']', '', s)
        s = re.sub(r'[^\u4e00-\u9fffA-Za-z0-9_，、：,\s-]+', ' ', s)
        s = re.sub(r'[a-zA-Z0-9_-]+', lambda m: m[0] if m[0].lower() in SAFE_WORDS else ' ◇ ', s)
        s = re.sub(r'(?:◇\s*)+', '◇ ', s)
        s = ' '.join(s.split()).strip('，、：,◇ ')
        if len(re.findall(r'[\u4e00-\u9fff]', s)) >= 4 or sum(x in SAFE_WORDS for x in s.lower().split()) >= 3:
            bits.append(s[:62])
    return bits


def dt(x):
    try:
        value = D.datetime.fromisoformat(x.replace('Z', '+00:00'))
        return value.timestamp() if value.tzinfo is not None else None
    except (ValueError, TypeError, AttributeError, OverflowError):
        return None


def load(only_sid=None):
    import json
    all_s = []
    counts = C.Counter()
    owners = C.defaultdict(list)
    text_owners = {r: C.defaultdict(list) for r in ('user', 'assistant')}
    entry_ids = C.Counter()
    for f in sorted(ROOT.rglob('*.jsonl')):
        if f.is_symlink():
            counts['ignored_symlink'] += 1
            continue
        counts['files'] += 1
        with f.open('rb') as fd:
            head = None
            s = None
            for no, raw in enumerate(fd, 1):
                counts['physical_rows'] += 1
                try:
                    e = json.loads(raw)
                    if not isinstance(e, dict):
                        raise ValueError()
                except (ValueError, UnicodeError):
                    counts['invalid_rows'] += 1
                    continue
                if no == 1:
                    head = e
                    if only_sid is not None and (head.get('type') != 'session' or head.get('id') != only_sid):
                        break
                    if head.get('type') == 'session':
                        ref = head.get('parentSession')
                        version = head.get('version')
                        s = {'sid': head.get('id'), 'cwd': head.get('cwd'), 'start': dt(head.get('timestamp')), 'end': None,
                             'file': f, 'depth': len(f.relative_to(ROOT).parts), 'fork': bool(ref),
                             'parent_hints': re.findall(UUID, ref) if isinstance(ref, str) else [],
                             'rows': [], 'leaves': set(), 'byid': {}, 'shared': set(),
                             'version': version if isinstance(version, int) else '?'}
                        counts['session'] += 1
                        all_s.append(s)
                    else:
                        counts['other_jsonl'] += 1
                elif s is not None:
                    eid = e.get('id')
                    entry_ids[eid] += 1
                    parent = e.get('parentId')
                    if eid in s['byid']:
                        counts['duplicate_entry_in_file'] += 1
                        continue
                    if parent is not None and parent not in s['byid']:
                        counts['bad_parent'] += 1
                    ts = dt(e.get('timestamp'))
                    if ts is not None:
                        s['end'] = max(s['end'] or ts, ts)
                    m = e.get('message') if e.get('type') == 'message' else None
                    role = m.get('role') if isinstance(m, dict) else None
                    typ = e.get('type')
                    rec = {'no': no, 'id': eid, 'p': parent, 'kind': typ, 'role': role,
                           'target': e.get('targetId') if typ == 'context_edit' else e.get('firstKeptEntryId') if typ == 'compaction' else None}
                    if role in text_owners:
                        utterance = text(m).strip()
                        if len(utterance) >= 45:
                            signature = hashlib.sha256(utterance.encode()).digest()
                            text_owners[role][signature].append((s['sid'], no, eid))
                    if typ == 'custom_message' and e.get('customType') in PLAN_EVENTS:
                        rec['hint'] = e['customType']
                    if typ == 'context_edit':
                        rec['hint'] = 'null_replacement' if e.get('replacement') is None else 'replacement_present'
                    if role == 'user':
                        rec['text'] = text(m)
                        if re.fullmatch(r'continue[.! ]*', utterance, re.I):
                            rec['hint'] = 'bare_continue'
                        elif utterance.startswith('Plan '):
                            rec['hint'] = 'plan_prefix'
                        plain = clean(rec['text'])
                        rec['mark'] = tuple(k for k, p in MARK.items() if p.search(plain))
                        rec['key'] = (eid, hashlib.sha256(raw.strip()).digest())
                        owners[rec['key']].append(s)
                    elif role == 'assistant':
                        rec['text_nonempty'] = bool(text(m).strip())
                        rec['tools'] = [(x.get('name'), x.get('id')) for x in m.get('content', [])
                                        if isinstance(x, dict) and x.get('type') == 'toolCall']
                    elif role == 'toolResult':
                        rec['call'] = m.get('toolCallId')
                        rec['error'] = bool(m.get('isError'))
                    s['rows'].append(rec)
                    s['byid'][eid] = rec
                    s['leaves'].discard(parent)
                    s['leaves'].add(eid)
                else:
                    counts['other_rows_after_head'] += 1
    for pool in owners.values():
        if len(pool) > 1:
            ids = {s['sid'] for s in pool}
            for s in pool:
                s['shared'].update(ids - {s['sid']})
    for s in all_s:
        p = s['rows'][-1]['id'] if s['rows'] else None
        chain = []
        seen = set()
        while p in s['byid'] and p not in seen:
            seen.add(p)
            r = s['byid'][p]
            chain.append(r)
            p = r['p']
        s['chain'] = list(reversed(chain))
        s['users'] = [r for r in s['chain'] if r['role'] == 'user']
        s['mark_counts'] = C.Counter(k for r in s['users'][1:] for k in r['mark'])
        s['hints'] = C.Counter(r['kind'] for r in s['chain'] if r['kind'] in HINTS)
    counts['entry_ids_reused_anywhere'] = sum(n > 1 for n in entry_ids.values())
    return all_s, counts, text_owners


def loc(r):
    return f'{r["no"]}:{safeid(r["id"])}' if r else '?'


def sloc(s):
    return f'{safeid(s["sid"])}@1'


def locate(ss, counts, text_owners):
    print('inventory', sorted(counts.items()), 'header_versions', C.Counter(s['version'] for s in ss),
          'distinct_sid', len({s['sid'] for s in ss}))
    print('depth 2/5', C.Counter(s['depth'] for s in ss),
          'parentSession', sum(s['fork'] for s in ss),
          'shared_exact_user', sum(bool(s['shared']) for s in ss),
          'branched', sum(len(s['leaves']) > 1 for s in ss),
          'physical_user', sum(r['role'] == 'user' for s in ss for r in s['rows']),
          'terminal_chain_user', sum(len(s['users']) for s in ss),
          'max_nonheader_rows', max((len(s['rows']) for s in ss), default=0))
    print('physical_hint_events', C.Counter(r['kind'] for s in ss for r in s['rows'] if r['kind'] in HINTS))
    print('terminal_followups', sum(max(0, len(s['users'])-1) for s in ss), 'lexical (nonexclusive)',
          dict(sorted(C.Counter(k for s in ss for r in s['users'][1:] for k in r['mark']).items())))
    parent_index = {s['sid']: s for s in ss}
    links = sorted((p, s['sid']) for s in ss for p in set(s['parent_hints']) if p in parent_index and p != s['sid'])
    print('parent_field_depths', dict(sorted(C.Counter(s['depth'] for s in ss if s['fork']).items())),
          'parent_embedded_id_links', len(links), 'unique_targets', len({p for p,_ in links}),
          'lower_depth_targets', sum(parent_index[p]['depth'] < parent_index[c]['depth'] for p,c in links))
    for depth in (2,5):
        hit = next(((p,c) for p,c in links if parent_index[c]['depth'] == depth), None)
        if hit:
            print('  parent/child_header_example', *(sloc(parent_index[sid]) for sid in hit))
    for role in ('user', 'assistant'):
        groups = sorted(sorted(v) for v in text_owners[role].values() if len({r[0] for r in v}) > 1)
        print('exact_trimmed_text>=45', role, 'cross_sid_groups', len(groups))
        for g in groups[:8]:
            a, b = next((a,b) for a,b in itertools.combinations(g,2) if a[0] != b[0])
            print(' ', *(f'{safeid(sid)}@1 {no}:{safeid(eid)}' for sid,no,eid in (a,b)))
    eligible = [s for s in ss if s['depth'] == 2 and not s['fork'] and not s['shared'] and len(s['leaves']) == 1]
    print('single_chain_depth2_no_fork_or_exact_shared_user', len(eligible))
    strata = [
        ('short_repair', 3, 5, lambda s: (2*s['mark_counts']['COR'] + s['mark_counts']['LIM'], s['mark_counts']['COR'])),
        ('medium_acceptance', 6, 12, lambda s: (2*s['mark_counts']['ACC'] + s['mark_counts']['ADD'], s['mark_counts']['ACC'])),
        ('long_switch', 13, 20, lambda s: (2*s['mark_counts']['SWT'] + s['mark_counts']['CON'], s['mark_counts']['SWT'])),
        ('harness_context', 4, 14, lambda s: (bool(s['hints']['context_edit']) + bool(s['hints']['compaction']),
                                                bool(s['hints']['custom_message']),
                                                sum(s['mark_counts'][k] for k in ('COR', 'LIM', 'ACC')))),
    ]
    for name, lo, hi, score in strata:
        fit = [s for s in eligible if lo <= len(s['users']) <= hi]
        fit.sort(key=lambda s: (tuple(-x for x in score(s)), len(s['rows']), s['sid']))
        print(name, 'eligible', len(fit))
        for s in fit[:4]:
            print(' ', sloc(s), 'n/u', len(s['rows']), len(s['users']), 'score', score(s),
                  'user anchors', ' '.join(f"{loc(r)}[{','.join(r['mark'])}]" for r in s['users']))
    pairs = []
    bysid = {s['sid']:s for s in ss}
    for a in ss:
        for sid in sorted(a['shared']):
            if a['sid'] >= sid:
                continue
            b = bysid[sid]
            br = {r['key']: r for r in b['rows'] if 'key' in r}
            common = [(r, br[r['key']]) for r in a['rows'] if r.get('key') in br]
            pairs.append((a, b, common))
    pairs.sort(key=lambda p: (-len(p[2]), not(p[0]['fork'] or p[1]['fork']), p[0]['sid'], p[1]['sid']))
    print('exact_user_record_overlap_pairs', len(pairs), 'pairs_with_explicit_parent_field_on_either_side',
          sum(a['fork'] or b['fork'] for a,b,_ in pairs))
    for a,b, common in pairs[:5]:
        print(' ', sloc(a), sloc(b), 'parent_fields', int(a['fork']), int(b['fork']), 'common_user', len(common),
              'first', *(loc(r) for r in common[0]), 'last', *(loc(r) for r in common[-1]))
    branch = [s for s in ss if s['depth'] == 2 and not s['fork'] and not s['shared'] and len(s['leaves']) > 1
              and 3 <= len(s['users']) <= 12 and any(r['role'] == 'user' and r not in s['chain'] for r in s['rows'])]
    branch.sort(key=lambda s:(len(s['rows']),s['sid']))
    print('short_branch_candidates', len(branch))
    for s in branch[:3]:
        on = {r['id'] for r in s['chain']}
        print(' ', sloc(s), 'n/u', len(s['rows']), len(s['users']), 'leaves', len(s['leaves']),
              'off_terminal_user', ' '.join(loc(r) for r in s['rows'] if r['role']=='user' and r['id'] not in on))


def continuity(ss):
    # 同记录 cwd 的非重叠终端链；词项包括 CJK 二元组，仅用用户文本作相似度。
    pool = [s for s in ss if s['depth'] == 2 and not s['fork'] and not s['shared'] and
            len(s['leaves']) == 1 and s['users'] and s['start'] is not None and s['end'] is not None and s['cwd']]
    sets = {(s['sid'],r['id']):words(r['text']) for s in pool for r in s['users']}
    df = C.Counter(w for ws in sets.values() for w in ws)
    weights = {w:math.log((1+len(sets))/(1+n))**2 for w,n in df.items()}
    norm = {k:math.fsum(weights[w] for w in sorted(ws)) for k,ws in sets.items()}
    total = same = cue = 0
    hits = []
    for later in sorted(pool, key=lambda s: (s['start'], s['sid'])):
        first = later['users'][0]
        k2 = later['sid'], first['id']
        ws2 = sets[k2]
        for earlier in pool:
            gap = later['start'] - earlier['end']
            if earlier is later or not 0 <= gap <= 3 * 86400:
                continue
            total += 1
            if earlier['cwd'] != later['cwd']:
                continue
            same += 1
            has_cue = 'CON' in first['mark']
            cue += int(has_cue)
            for prev in earlier['users'][-3:]:
                k1 = earlier['sid'], prev['id']
                ws1 = sets[k1]
                if len(ws1) < 6 or len(ws2) < 6:
                    continue
                joint = math.fsum(weights[w] for w in sorted(ws1 & ws2))
                cosine = joint / math.sqrt(norm[k1]*norm[k2])
                if cosine >= .06:
                    hits.append((has_cue,cosine,gap, earlier,later,prev,first))
    hits.sort(key=lambda h:(not h[0], -h[1],h[2],h[3]['sid'],h[4]['sid'],h[5]['no']))
    print('cross_eligible',len(pool),'within_72h_pairs',total,'same_cwd_pairs',same,'later_first_CON_pairs',cue,
          'candidate_anchor_pairs',len(hits),'candidate_session_pairs',len({(h[3]['sid'],h[4]['sid']) for h in hits}))
    seen = set()
    shown = C.Counter()
    for c, sim, gap, a, b, p, q in hits:
        key = a['sid'], b['sid']
        if key in seen or shown[c] >= 6:
            continue
        seen.add(key)
        shown[c] += 1
        print(' ', sloc(a), loc(p), '->', sloc(b), loc(q), 'CON', int(c), 'cos', round(sim,3),
              'gap_bucket', '<1h' if gap<3600 else '1–24h' if gap<86400 else '24–72h')


def index(s, bounds):
    on = {r['id'] for r in s['chain']}
    print(sloc(s), 'n', len(s['rows']), 'leaf', len(s['leaves']), 'fork', int(s['fork']))
    calls = {(r['id'],cid):r for r in s['rows'] for _,cid in r.get('tools', ()) if cid}
    for i, r in enumerate(s['rows']):
        if bounds and not bounds[0] <= r['no'] <= bounds[1]:
            continue
        role = r['role']
        irregular = r['p'] != (s['rows'][i-1]['id'] if i else None)
        if not (role == 'user' or r.get('text_nonempty') or r.get('tools') or role == 'toolResult' or
                r['kind'] in HINTS or irregular):
            continue
        label = role if role in ROLE else r['kind'] if r['kind'] in HINTS or r['kind'] == 'custom' else '?'
        tags = [loc(r), '+' if r['id'] in on else '-', label]
        if 'hint' in r:
            tags += [r['hint']]
        if irregular:
            tags += ['parent='+loc(s['byid'].get(r['p']))]
        if 'mark' in r:
            tags += [','.join(r['mark'])]
        if r.get('text_nonempty'):
            tags += ['text']
        if r.get('target'):
            tags += ['target='+loc(s['byid'].get(r['target']))]
        if r.get('tools'):
            tags += [('tool='+name if name in KNOWN_TOOLS else 'tool=?')+':'+callid(cid) for name,cid in r['tools']]
        if role == 'toolResult':
            tags += [callid(r['call']), 'error=' + str(int(r['error']))]
            p = r['p']
            while p in s['byid']:
                if (p,r['call']) in calls:
                    tags += ['call_at='+loc(calls[(p,r['call'])])]
                    break
                p = s['byid'][p]['p']
        print(' '.join(tags))


def peek(s, nos, max_fragments, match):
    import json
    print(sloc(s))
    with s['file'].open('rb') as h:
        for n, row in enumerate(h, 1):
            if n not in nos:
                continue
            e = json.loads(row)
            m = e.get('message', {})
            if e.get('type') != 'message' or m.get('role') not in ('user','assistant'):
                print(f'{n}:{safeid(e.get("id"))} [非用户/助手文本]')
                continue
            bits = snippets(text(m))
            if match:
                bits = [b for b in bits if match.search(b)]
            if len(bits) > max_fragments:
                indices = ([0] if max_fragments == 1 else [i*(len(bits)-1)//(max_fragments-1) for i in range(max_fragments)])
                bits = [bits[i] for i in indices]
            print(f'{n}:{safeid(e.get("id"))} {m.get("role")}:', ' … '.join(bits) or '[无可显示片段]')


def main():
    p = argparse.ArgumentParser()
    mode = p.add_mutually_exclusive_group()
    mode.add_argument('--index', metavar='SID')
    mode.add_argument('--peek', nargs='+', metavar='SID/LINE')
    p.add_argument('--lines', nargs=2, type=int, metavar=('FIRST', 'LAST'))
    p.add_argument('--match', metavar='REGEX')
    p.add_argument('--max-fragments', choices=(1,2,3), type=int, default=2)
    a = p.parse_args()
    if not ROOT.is_dir():
        sys.exit('请从仓库根运行')
    sid = a.peek[0] if a.peek else a.index
    ss, counts, text_owners = load(sid)
    if sid is not None:
        hit = [s for s in ss if s['sid'] == sid]
        if len(hit) != 1 or safeid(sid) == '?':
            sys.exit('Session ID 未唯一定位')
        if a.index:
            index(hit[0], a.lines)
        else:
            nos = {int(n) for n in a.peek[1:]}
            if not 0 < len(nos) <= 16 or min(nos) < 2:
                sys.exit('指定 1–16 个非头部行号')
            peek(hit[0],nos,a.max_fragments,re.compile(a.match,re.I) if a.match else None)
    else:
        locate(ss,counts,text_owners)
        continuity(ss)

if __name__ == '__main__':
    main()
