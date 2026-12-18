"""Offline tests. Never contact Discord or Anthropic."""
import datetime
import json
import os
from types import SimpleNamespace as S
from unittest.mock import Mock

os.environ.update(TARGET_CHANNEL_ID="1"*18, FORWARD_CHANNEL_ID="2"*18,
                  SUMMARY_CHANNEL_ID="", SPECIAL_BOT_ID="", DISCORD_BOT_TOKEN="offline")
import main as m


def msg(i, a, t=1):
    return S(id=i, channel=S(id=t, name=f"times-user{a}"),
             author=S(id=a, display_name=f"社員{a}", name=f"user{a}"),
             mentions=[], content=f"記事{i}", created_at=datetime.datetime.now(m.JST))


data = [msg(i, 1) for i in range(1000)] + [msg(1000, 2), msg(1001, 3, 2)]
body, refs = m.balanced_log(data)
rows = [json.loads(x) for x in body.splitlines()]
assert len(rows) == 14 and rows[11][-1] == "記事999"
assert refs[rows[-1][0]][1] == "社員3" and "社員" not in body
assert m.balanced_log(data)[0] != body

example = msg(1, 1)
example.mentions = [S(name="Guest", display_name="客人")]
example.content = ("社員1 USER1 Guest 客人 times-user1 <@123456789012345678> "
                   "<#123456789012345678> abc@example.org ０９０-１２３４-５６７８ "
                   "https://private.example/test 鈴木さん @someone 金曜に決定。")
payload, lookup = m.balanced_log([example])
ref, alias, clean = json.loads(payload)
assert clean == "金曜に決定。", clean
assert lookup[ref] == (alias, "社員1")
assert m.balanced_log([]) == ("", {})


def reply(data, stop="end_turn"):
    return S(content=[S(text=json.dumps(data))], stop_reason=stop)


m.anthropic_client = Mock()
create = m.anthropic_client.messages.create


def test(*responses):
    create.side_effect = responses
    return m.generate_summary(payload, "見出し", lookup)


good = dict(ref=ref, speaker=alias, text="日程：金曜に決定。")
expected = "見出し\n• **社員1** — 日程：金曜に決定。"
assert test(reply([], "max_tokens"), reply([good])) == expected
assert create.call_args.kwargs["messages"] == [{"role": "user", "content": payload}]
assert "社員1" not in str(create.call_args)
assert test(reply([good, good]), reply([])) == expected
assert test(reply([])) is None
for bad in [dict(good, ref="M999"), dict(good, speaker="unknown"),
            dict(good, text="日程：未完"), dict(good, text=f"情報：{alias}。"),
            dict(good, text="日程："+"😀"*100+"。")]:
    try:
        test(reply([bad]), reply([bad]))
    except ValueError:
        pass
    else:
        raise AssertionError("Invalid attribution or output accepted")

thread = Mock(spec=m.discord.Thread)
thread.parent_id = m.TARGET_CHANNEL_ID
thread.is_private.return_value = True
assert not m.eligible(thread)
thread.is_private.return_value = False
assert m.eligible(thread)
thread.parent_id = m.FORWARD_CHANNEL_ID
assert not m.eligible(thread)
for sample in ("sk-" + "a"*32, "xoxp-" + "a"*25, "https://hooks.slack.com/services/" + "a"*22,
               "Bearer " + "x"*20, "github_pat_" + "x"*26, "https://discord.com/api/webhooks/" + "9"*17):
    example.content = "共有不可 " + sample
    example.embeds = []
    assert m.unsafe_post(example)
    assert m.balanced_log([example]) == ("", {})
    example.content = "通常の投稿"
    example.embeds = [S(to_dict=lambda: {"description": sample})]
    assert m.unsafe_post(example)
assert not m.sensitive("AWSやSlackについての通常の投稿")
print("Minutes offline tests passed")
