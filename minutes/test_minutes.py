"""Run with python test_minutes.py. No API or Discord connections."""
import os
os.environ.update(TARGET_CHANNEL_ID="1"*18, FORWARD_CHANNEL_ID="2"*18,
                  SUMMARY_CHANNEL_ID="", SPECIAL_BOT_ID="", DISCORD_BOT_TOKEN="offline")
import main as m
from types import SimpleNamespace as S
from unittest.mock import Mock
import json,datetime
def msg(i,a,t=1):
    return S(id=i,channel=S(id=t,name=str(t)),author=S(id=a, display_name=str(a)),clean_content=str(i),created_at=datetime.datetime.now(m.JST))
rows=[json.loads(x) for x in m.balanced_log([msg(i,1) for i in range(1000)]+[msg(1000,2),msg(1001,3,2)]).splitlines()]
assert len(rows)==14 and rows[-1][2]=='3' and rows[-2][2]=='2' and rows[11][-1]=='999'
def reply(data,stop='end_turn'):
    return S(content=[S(text=json.dumps(data))],stop_reason=stop)
m.anthropic_client=Mock()
def test(*responses):
    m.anthropic_client.messages.create.side_effect=responses
    return m.generate_summary('log','見出し')
good='日程：金曜に決定。'
assert test(reply(['未完'],'max_tokens'),reply([good]))=='見出し\n• '+good
assert test(reply([good,'長文：'+'あ'*2000+'。']),reply(['失敗']))=='見出し\n• '+good
assert test(reply([])) is None
assert m.units(test(reply([str(i)+'：'+'😀'*68+'。' for i in range(6)])))<=1200
try: test(reply([good],'max_tokens'),reply(['未完']))
except ValueError: pass
else: raise AssertionError
assert test(S(stop_reason='end_turn',content=[S(text='```json\n["日程：金曜に決定。"]\n```')]))=='見出し\n• '+good

thread = Mock(spec=m.discord.Thread)
thread.parent_id = m.TARGET_CHANNEL_ID
thread.is_private.return_value = True
assert not m.eligible(thread)
thread.is_private.return_value = False
assert m.eligible(thread)
thread.parent_id = m.FORWARD_CHANNEL_ID
assert not m.eligible(thread)
print("Minutes offline tests passed")
