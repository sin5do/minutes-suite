# Minutes

指定した親チャンネルの公開スレッドで新着を受け取り、同じサーバーのテキストチャンネルにまとめます。Jump で元の投稿を開けます。非公開スレッドは対象外です。

## 導入手順

1. [Discord Developer Portal](https://discord.com/developers/applications) でアプリを作り、Bot の Message Content Intent をオンにします。Guild Install で bot を選び、サーバーに追加します。
2. 読み取り先でチャンネルの閲覧と履歴の閲覧、投稿先で閲覧・送信・埋め込みリンク・ファイル添付を許可します。投稿先の閲覧者が元のスレッドを読んでよい人に限られるか確認してください。
3. Python 3.11以降で以下を実行します。コマンドはリポジトリ直下から開始します。

```sh
cd minutes
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
cp env.example .env
```

4. Discordの開発者モードでIDをコピーし、手元の `.env` に Bot Token、親チャンネルの TARGET_CHANNEL_ID、別チャンネルの FORWARD_CHANNEL_ID を設定します。
5. `python main.py` で起動し、テスト用の公開スレッドで本文とJumpを確認します。常時動作にはプロセスを起動したままにします。

## オプションと注意点

- 週報は任意です。投稿データを外部APIで処理してよい場合だけ SUMMARY_CHANNEL_ID と ANTHROPIC_API_KEY を両方設定します。API利用料が発生します。モデルは ANTHROPIC_MODEL で変更できます。
- SPECIAL_BOT_ID は特定Botの埋め込みを転送する場合のみ指定します。
- 編集・削除の反映はメモリ上の対応表に依存します。再起動後や保存期限を過ぎた転送済み投稿は、転送先でも確認してください。
- ローカルテストは `python test_minutes.py` で実行します。

## 週報のデータの扱い

週報は公開スレッドの本文を対象にします。処理ごとに発言者に一時的な仮名を振り、投稿参照・仮名・加工済みの本文だけをAnthropic APIに送ります。スレッド名、投稿日時、Discord ID、名前の対応表は送信項目に含めません。対応表は週報作成中のメモリにのみ保持し、返された投稿参照と仮名が一致した項目にDiscordの表示名を付けます。通知メンションは無効です。

本文の既知の表示名・ユーザー名、メンション、URL、メールアドレス、電話番号などをパターンで除去します。完全な匿名化は保証できません。未登録の人名や別名、業務内容、文脈から個人や組織が分かることがあります。発言内容の要約には誤りが生じる場合があります。外部送信が許可されない環境では SUMMARY_CHANNEL_ID を空欄にして週報を無効にしてください。
