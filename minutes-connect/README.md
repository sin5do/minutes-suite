# Minutes Connect | 個人AWS版

自分のtimesから、選んだ本文や添付画像を外部へ共有する個人用Discordアプリです。会社のMinutes、EC2、管理者の認証情報は使いません。会社のサーバー側にこのBotを追加する必要はありません。利用者ごとに独立したAWS環境とDiscordアプリを用意します。

**導入先ごとに動作確認してください。** まず自分だけが見られる別サーバーのテスト用チャンネルに、個人情報のない文章を1件送って確認してください。社外共有のルールと転送先の利用規約を確認してください。

## 普段の操作

1. 元のtimesスレッドで、自分の投稿をPCでは右クリック、スマホでは長押しします。社内タイムラインのBot投稿は対象外です。Jumpから元投稿に戻ってください。
2. アプリ → 外部に共有。社名・氏名・連絡先・社内URLを削り、編集した本文で次へ進みます。画像だけの投稿は本文を空欄にできます。返信元や投稿者名は付けません。
3. 対応画像があるときは本人だけに見える画面で画像を選ぶか「本文のみ」を押します。宛先を選んで、本文・画像・宛先を確認します。ここまでは外部の投稿先に送信しません。
4. 「○件へ送信」を押すと選択した宛先に送信します。キャンセル可能なのはこのボタンを押す前までです。編集は5分、宛先選択と最終確認は各3分です。送信結果は宛先別に表示します。

毎回、本人の操作が必要です。自動転送、過去投稿の一括取得、定期実行、管理者による一斉更新の機能はありません。初回設定はPCを推奨します。

## 画像とリンク

- 自分の投稿の添付画像から JPEG・PNG・GIF・WebP を最大4枚、合計8 MiBまで選択できます。動画やリンク先の画像は対象外です。画像を選択した場合はDiscordとSlackに送れます。Xは本文のみです。
- 画像はDiscordから送信確定後に取得し、各サービスへファイルとしてアップロードします。元のファイル名は付け替えます。位置情報などのメタデータや画像内の個人情報は除去しないため、共有前に確認してください。取得失敗時は本文も送りません。
- Slackの本文では http と https のURLをリンクにします。本文のみの投稿ではリンクカードの展開を無効にします。既存の投稿は変更しません。

## 1　Discordで5つの値を確認する

パスワード、Bot Token、秘密鍵をこの段階で入力する欄はありません。以下はすべて**自分で**設定します。
[Discord Developer Portal](https://discord.com/developers/applications) で New Application を選び、新しく個人用アプリを作ります。会社のMinutesのアプリは使いません。Installation の Installation Contexts で User Install を有効にし、User Install のスコープに applications.commands を指定します。Guild Install は不要です。

| AWS入力欄 | 値の場所 |
| --- | --- |
| DiscordAppId | 個人アプリの General Information → Application ID |
| DiscordPublicKey | 同じ画面の Public Key（64桁）。Client Secretではありません |
| MyDiscordUserId | Discordのユーザー設定 → 詳細設定 → 開発者モードをオン、自分のプロフィールからユーザーIDをコピー |
| SourceServerId | timesがあるサーバーのID |
| MyTimesThreadId | 自分のtimesの公開スレッドのID。親チャンネルIDやメッセージIDを使わないこと |

元のtimesでメッセージリンクをコピーすると、https://discord.com/channels/サーバーID/スレッドID/投稿ID の順です。先頭と中央の数字が最後の2項目です。非公開スレッドや通常チャンネルは対象外です。

## 2　自分のAWSに入れる

1. AWSに自分でログインし、[CloudFormation（東京）](https://ap-northeast-1.console.aws.amazon.com/cloudformation/home?region=ap-northeast-1#/stacks/create/template) を開きます。スタックの作成 → 新しいリソースを使用 → 既存のテンプレートを選択 → テンプレートファイルのアップロード。**minutes-connect.yaml** だけを指定します。ZIPやJSはアップロードしません。
2. スタック名を minutes-connect として、上の5つの値を入力します。Xを使う人だけ EnableX を Yes にします。後からスタックの更新でも変更できます。
3. 内容を確認し、IAMロール作成の確認にチェックして作成。CREATE_COMPLETE まで待ち、「出力」タブを開きます。
4. 出力の InteractionsEndpoint を末尾の / までコピーし、Discordの個人アプリの General Information → Interactions Endpoint URL に保存します。署名検証に失敗する場合はPublic Keyを見直します。コールドスタートで失敗する場合はしばらくして再度保存してください。
5. 出力の PersonalInstallLink を自分のブラウザで開き、自分のアカウントに追加します。外部アプリの利用が社内で制限されている場合は管理者に確認してください。

AWSで作成するのはLambda関数と公開HTTPSエンドポイント、DynamoDB、Secrets Managerのシークレット1個（X有効時は2個）、専用IAMロールと必要な権限です。公開URLにはDiscord署名の検証、Xの認証コールバックには使い捨てのstateとPKCEを使います。認証に失敗したリクエストでもLambda呼び出し料金は発生し得ます。Secrets Managerは保管中も費用がかかります。[AWS料金](https://aws.amazon.com/secrets-manager/pricing/) と [X料金](https://docs.x.com/x-api/getting-started/pricing) をご確認ください。予算アラートの設定を推奨します。

## 3　まずテスト用Discordを1か所だけ設定する

別サーバーの通常のテキストチャンネルで、管理権限のある人が「チャンネルの編集 → 連携サービス → ウェブフック」から専用Webhookを作ります。名前とアイコンはそのWebhookのものになります。チャンネルIDは転送先のIDをコピーします。Webhook URLは投稿できる秘密情報です。**チャット・Git・会社のBotには貼らないでください。**

自分のDiscord個人アプリの Bot → Reset Token で登録用トークンを取得します。既存Botのトークンをリセットしないでください。

CloudFormationの出力 EditTargets から個人のSecrets Managerを開きます。リンクで開けない場合はスタック「リソース」→ Credentials の物理IDで探します。シークレットの値を取得 → 編集 → プレーンテキストで、次の例の値を置換して保存します。IDはすべて引用符を残してください。

~~~json
{
  "botToken": "個人DiscordアプリのBot Token",
  "targets": [
    {
      "kind": "discord",
      "name": "テスト用",
      "channel": "転送先チャンネルの数字ID",
      "url": "転送先のWebhook URL"
    }
  ]
}
~~~

1. 出力の SetupLambda でLambdaの「テスト」を開きます。新しいプライベートテストイベントを作り、JSONを **{"setup":"register"}** に置換して実行します。ここに秘密情報は入力しません。
2. 結果の registered が「外部に共有」なら成功です。**Credentials の先頭の "botToken": "...", の行を丸ごと削除して保存**してください。登録後にその個人アプリのBot Tokenをもう一度リセットすれば旧トークンは無効になります。新しい値は通常の利用では不要です。古いシークレットのバージョンがAWSに残る場合があります。
3. Discordを開き直し、テスト投稿でキャンセル→送信の順に試します。キャンセル時に転送先へ届かず、送信時に1件だけ届くことを確認します。

## 4　必要に応じて他の宛先を追加する

Credentials の targets 配列内に必要なオブジェクトをカンマで区切って追加します。合計8件、Xは1件まで。各nameは重複を避け、日本語・英数字・空白などで32文字以内にします。設定変更後は新しく共有を開始してください。コマンドの再登録は不要です。

### Slack

既存のアプリは「OAuth & Permissions」の「User Token Scopes」に files:write を追加し、Reinstall to Workspace で再認証します。User OAuth Token が変わった場合は Secrets Manager の該当する Slack の token だけを更新します。本文のみなら chat:write だけで利用できます。

[Slackアプリ管理画面](https://api.slack.com/apps) で「From a manifest」から同梱の [slack-manifest.json](slack-manifest.json) を使うか、手動で自分用アプリを作成し、OAuth & Permissions の **User Token Scopes** に chat:write と画像用の files:write を設定。ワークスペースにインストールして本人のUser OAuth Tokenを取得します。管理者承認が必要な場合があります。Bot用のxoxbは利用できません。この版はxoxp形式を対象とし、有効期限がある場合は手動で再認証します。本人が投稿できるチャンネルを使用してください。

~~~json
{"kind":"slack","name":"勉強会 tips","channel":"C12345678","user":"U12345678","token":"xoxp-本人のトークン"}
~~~

user はSlackプロフィールからコピーしたメンバーIDです。channel はSlackのチャンネルIDです。権限と本人IDを検証してから投稿します。

### X

1. EnableX を Yes にします。[X Developer Console](https://console.x.com/) で個人アプリを作り、OAuth 2.0の機密クライアント（Web App、読み書き可）を設定します。料金設定も確認してください。
2. Callback URLに InteractionsEndpoint の末尾の / に x を続けたURLを登録します。例は https://abc123.lambda-url.ap-northeast-1.on.aws/x です。redirect にも同じURLを入れます。userは自分のXユーザー名から@を除いたものです。

~~~json
{"kind":"x","name":"個人","user":"your_handle","clientId":"OAuth2のClient ID","clientSecret":"OAuth2のClient Secret","redirect":"https://abc123.lambda-url.ap-northeast-1.on.aws/x"}
~~~

3. SetupLambda のプライベートテストで **{"setup":"x"}** を実行。結果の authorize のURLを本人だけが10分以内にブラウザで開き、Xで許可します。URLは他人と共有しません。許可する範囲は tweet.read、users.read、tweet.write、offline.access です。認証後は専用シークレットにトークンが保存されます。
4. X側の文字数制限と利用可能なAPI枠が適用されます。本人確認のため投稿時にもユーザー情報を取得します。認証失効時は再度 3 を実行します。

## 注意・停止・更新

- システム開発者に権限を渡さないため、自分だけが管理するAWS、Discordアプリ、各サービスの認証情報を使ってください。会社管理のAWSで管理者が権限を変更できる場合、この分離は保証されません。AWSの管理者やコードを変更できる人には秘密情報を取得できる可能性があります。更新内容を確認してから手動で反映します。
- 送信内容はDiscordの本人向け画面、個人AWSの処理中と非同期イベント、選択先を通ります。会社のMinutesには追加送信しません。元のtimesに対する既存の社内転送・週報は別に動作します。DynamoDBには本文のハッシュ、選択番号、確認状態、短期の認証用データに加え、添付画像の署名付きURLと形式・サイズを一時保存します。画像本体は保存しません。期限はコードで強制し、AWSのTTL削除は遅れる場合があります。本文をログに書き込む機能はありません。
- 確定時には編集画面の内容を送ります。元投稿の削除や変更は共有下書きや外部投稿に同期しません。複数宛先の一部だけ成功する場合があります。失敗時に自動再投稿しません。エラーやタイムアウトの場合、再操作前に各宛先を確認してください。個人情報や秘密の検出は不完全です。
- 停止時はDiscordの個人アプリを解除し、専用Webhookの削除、SlackとXのアクセス許可の取り消し、CloudFormationスタックの削除を行います。削除前に必要な設定を確認してください。アップロード用S3に残ったテンプレートも必要に応じて整理します。既に送信した投稿は各投稿先で管理してください。
- 開発者向け。Node.js 24で node --test test.js、Python 3で python3 build.py、cfn-lint minutes-connect.yaml。Lambda同梱のAWS SDK v3とNode.jsの標準機能を使用します。発行済み認証情報や個人IDを配布物に入れないでください。個人用のため初期値は空です。
