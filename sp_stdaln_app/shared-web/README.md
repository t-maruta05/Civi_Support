# Civilization Shared Web

共有セッションを扱うための独立 Web アプリです。既存ルートのローカル MVP
とは別にビルドし、共有版には PWA / Service Worker / ローカル盤面保存を含めません。
ただし、同一ブラウザのホスト復帰に必要なセッション ID と参加コードだけは保存します。

## Current State

- 匿名ホスト ID 単位のセッション作成制限と、Supabase Cron で実行する期限切れデータ cleanup
- セッション作成・参加の入口 UI
- 4桁参加コード、3分の新規参加期限、ゲーム最大4人・接続端末最大8台の入力ルール
- Supabase Anonymous Sign-Ins と Cloudflare Turnstile による新規匿名認証の bot 対策
- ホストのセッション作成、4桁コードによるゲスト参加、参加済みゲストへのセッション番号表示、private Broadcast 購読 UI
- RPC と private Broadcast で同期する Civilization プレイヤー盤面
- 数値増減、隊商 / 建設計画の切替、生産点・商業点合計の表示
- プレイヤー名・文明の共有編集、ローマの第3開拓隊、郊外の文化点結果表示
- Realtime 購読時の認証設定と、購読成立時の最新状態再取得
- RPC 応答と Broadcast の両方で revision を比較し、遅れて届いた古い状態を破棄
- 参加端末名、接続端末上限、ホストの参加端末一覧確認、ゲーム開始ロビー
- 匿名認証セッションを失ったゲストの再参加申請とホスト承認による端末権限移管
- ホストによるセッション終了と、終了通知または再接続時の終了確認によるゲストの入口画面への復帰
- ホストがタブを閉じた場合の、同一ブラウザ向け `セッションに戻る` 操作
- 参加コードの誤入力を端末単位で一時制限し、同一匿名 ID の並行照合も直列化する軽量な総当たり対策
- ルールのユニットテスト

新規に Supabase 環境を構築する場合は、下記 migration SQL を SQL Editor で
番号順に一度ずつ実行してください。

```text
supabase/migrations/202605260001_create_shared_sessions.sql
supabase/migrations/202605260002_host_approved_rejoin.sql
supabase/migrations/202605260003_separate_members_from_game_players.sql
supabase/migrations/202605260004_end_session.sql
supabase/migrations/202605260005_shared_civilization_board.sql
supabase/migrations/202605260006_updated_board_layout.sql
supabase/migrations/202605270007_four_digit_join_code.sql
supabase/migrations/202605270008_limit_join_code_attempts.sql
supabase/migrations/202605270009_broadcast_session_end.sql
supabase/migrations/202605270010_limit_session_creation_and_cleanup.sql
supabase/migrations/202605270011_load_ended_session_state.sql
supabase/migrations/202605270012_serialize_join_code_attempts.sql
supabase/migrations/202605270013_resume_host_session.sql
```

`202605270012_serialize_join_code_attempts.sql` まで適用済みの場合は、
`202605270013_resume_host_session.sql` のみを追加実行してください。
`202605270011_load_ended_session_state.sql` まで適用済みの場合は、
`202605270012_serialize_join_code_attempts.sql`、
`202605270013_resume_host_session.sql` を順に追加実行してください。
`202605270010_limit_session_creation_and_cleanup.sql` まで適用済みの場合は、
`202605270011_load_ended_session_state.sql`、
`202605270012_serialize_join_code_attempts.sql`、
`202605270013_resume_host_session.sql` を順に追加実行してください。
`202605270009_broadcast_session_end.sql` まで適用済みの場合は、
`202605270010_limit_session_creation_and_cleanup.sql`、
`202605270011_load_ended_session_state.sql`、
`202605270012_serialize_join_code_attempts.sql`、
`202605270013_resume_host_session.sql` を順に追加実行してください。
以下で `012` までを追加実行するケースも、最後に `013` を実行してください。

再参加承認テストまで完了して `202605260001_create_shared_sessions.sql` と
`202605260002_host_approved_rejoin.sql` を既に実行済みのプロジェクトでは、
`202605260003_separate_members_from_game_players.sql` と
`202605260004_end_session.sql`、`202605260005_shared_civilization_board.sql`、
`202605260006_updated_board_layout.sql`、`202605270007_four_digit_join_code.sql`、
`202605270008_limit_join_code_attempts.sql`、`202605270009_broadcast_session_end.sql` を順に追加実行してください。

`202605260004_end_session.sql` まで適用済みの場合は、
`202605260005_shared_civilization_board.sql` と
`202605260006_updated_board_layout.sql`、`202605270007_four_digit_join_code.sql`、
`202605270008_limit_join_code_attempts.sql`、`202605270009_broadcast_session_end.sql` を順に追加実行してください。

`202605260005_shared_civilization_board.sql` まで適用済みの場合は、
`202605260006_updated_board_layout.sql` と `202605270007_four_digit_join_code.sql`、
`202605270008_limit_join_code_attempts.sql`、`202605270009_broadcast_session_end.sql` を順に追加実行してください。

`202605260006_updated_board_layout.sql` まで適用済みの場合は、
`202605270007_four_digit_join_code.sql` と `202605270008_limit_join_code_attempts.sql`、
`202605270009_broadcast_session_end.sql` を順に追加実行してください。

`202605270007_four_digit_join_code.sql` まで適用済みの場合は、
`202605270008_limit_join_code_attempts.sql` と `202605270009_broadcast_session_end.sql` を順に追加実行してください。

`202605270008_limit_join_code_attempts.sql` まで適用済みの場合は、
`202605270009_broadcast_session_end.sql` のみを追加実行してください。`005` より前に開始した
セッションは同期カウンター形式で、`006` より前に開始した盤面にはローマの第3開拓隊が
ありません。また、`007` より前に作成した8桁コードのセッションは新しい入力 UI から参加し直せません。更新後の画面確認には新しいセッションを作成してください。

## Planned Connection

- ブラウザ認証: Supabase Anonymous Sign-ins
- 状態更新: PostgreSQL RPC を経由して検証・保存
- 更新通知: Supabase Realtime private Broadcast
- 環境変数名: `VITE_SUPABASE_URL`,
  `VITE_SUPABASE_PUBLISHABLE_KEY`,
  `VITE_TURNSTILE_SITE_KEY`

実値や秘密情報はこのリポジトリへ保存しません。ブラウザ側へ設定するキーは
Supabase publishable key と Cloudflare Turnstile Sitekey のみとし、Supabase secret
key、service role key、Turnstile Secret key は扱いません。

## Turnstile Setup

公開 URL から匿名 Auth ユーザーを大量作成される試行を抑止するため、新規匿名認証時だけ
Cloudflare Turnstile のトークンを Supabase Auth へ渡します。既存の匿名セッションが
ブラウザに残っている場合は、再接続時に Turnstile を再要求しません。

1. Cloudflare Turnstile で Managed widget を作成し、Hostname に公開先
   `civilization-board-shared-web.pages.dev` を登録する。
2. widget の公開 `Sitekey` をローカルビルド環境の
   `VITE_TURNSTILE_SITE_KEY` に設定する。`Secret key` はフロントエンドへ設定しない。
3. `npm run build` を実行し、生成された `dist/` を Cloudflare Pages へ再デプロイする。
4. 公開画面で入口の `セキュリティ確認` が読み込まれることを確認する。
5. Supabase Dashboard の `Authentication > Bot and Abuse Protection` で CAPTCHA
   provider に Cloudflare Turnstile を選択し、Cloudflare の `Secret key` を設定して
   CAPTCHA protection を有効化する。

手順 5 は、必ず Turnstile 対応フロントエンドの公開後に行います。先に Supabase 側を
有効化すると、現在公開されている旧ビルドは CAPTCHA token を送らないため、新しい端末の
匿名サインインに失敗します。Turnstile は `interaction-only` 表示で実装しており、
通常のアクセスでは追加操作を求めず、確認が必要なアクセスだけ challenge を表示します。

## Phase S1 Sync Test

1. Supabase SQL Editor で migration SQL を実行する。
2. ホスト端末で参加者名と接続端末上限を指定して `セッションを作成` を押す。
3. ホストの待機ロビーに4桁のセッション番号と参加端末一覧が表示されることを確認する。
4. ホストのタブを閉じ、同じブラウザで公開 URL を開き直し、`セッションに戻る` で待機ロビーまたは盤面へ復帰できることを確認する。
5. 別ブラウザまたは別端末で、コードとゲストの参加者名を入力して参加する。
6. ゲストの待機ロビーにも入力したセッション番号が表示され、ホストで `一覧を更新` を押すとゲストの参加者名が表示されることを確認する。
7. ホストがゲームプレイヤー数を選択して `ゲーム開始` を押す。
8. 全端末が Civilization 共有盤面へ移動し、プレイヤーカードが表示されることを確認する。
9. ホストまたはゲストで数値増減、隊商 / 建設計画、プレイヤー名、文明を操作し、値、計算結果、revision が他端末へ直ちに同期することを確認する。
10. 文明を `ローマ` に変更し、輸送へ `開拓隊 3` が表示され、商業点合計に反映されることを確認する。
11. 新しいゲスト端末で同じ参加コードを使い `再参加を申請` する。
12. ホスト画面で `申請を更新` を押し、旧ゲスト端末名の権限移管を承認する。
13. 申請端末で `承認状態を確認` を押し、盤面を操作できることを確認する。
14. 移管前のゲスト端末では、以後の RPC 操作が拒否されることを確認する。
15. ホストで `セッションを終了して戻る` を押し、入口画面へ戻ることを確認する。
16. ゲスト端末が終了通知を受けて追加操作なしに入口画面へ戻ることを確認する。
17. 別ゲスト端末を終了直前にオフラインにし、終了データ保持期間内に再接続した場合も入口画面へ戻ることを確認する。
18. 別の未参加ブラウザで誤ったセッション番号を5回入力し、5回目で60秒の待機案内が表示されることを確認する。
19. 同じ匿名認証を使うブラウザから誤った参加または再参加コード照合を同時に送信しても、失敗回数の制限を回避できないことを確認する。

参加コードの平文はセッション作成結果としてホストへ返し、参加したゲストは入力済みの
値を画面状態として表示します。データベースには SHA-256 ハッシュのみを格納します。Phase S1 のクライアントは
Broadcast の受信のみを許可され、状態変更は RPC に限定されます。

4桁コードは対面で短時間に共有する検証用途の設定です。同じ匿名端末で10分以内に
5回コード照合に失敗した場合は、参加および再参加申請を60秒間待機させます。
同じ匿名 ID による参加と再参加のコード照合は DB 内で直列化し、同時送信による
失敗回数の取りこぼしを防ぎます。
匿名認証を作り直す試行への対策として Cloudflare Turnstile を組み込んでいます。
Turnstile の Dashboard / Supabase 設定を有効にしない配信ではこの対策は動作しません。

ホストの匿名認証セッションを失った場合の復旧は、この検証では対象外です。
セッション中はホスト端末のブラウザ保存領域を消去しないでください。
ホストのタブ閉じまたは再読込からの復帰に限り、ブラウザに保存したセッション ID と
参加コードを利用します。盤面状態の正本は引き続き Supabase です。

## Session Creation Limit and Cleanup

`202605270010_limit_session_creation_and_cleanup.sql` 適用後は、次の DB 制限が有効になります。

- 同一の匿名ホスト ID は、`waiting` または `active` の未終了セッションを同時に 1 件だけ開催できます。
- 同一の匿名ホスト ID が作成できるセッションは、終了済みを含めて直近 1 時間に 3 件までです。
- cleanup 実行時に、作成から 1 時間を超えた `waiting` セッションと、作成から 24 時間を超えた `active` セッションを終了し、接続中の端末へ終了を通知します。
- 終了して 1 時間を超えたセッションは関連データとともに削除します。
- 参加セッションがなく、作成から 24 時間を超えた匿名 Auth ユーザーを削除します。

cleanup は migration を適用しただけでは定期実行されません。Supabase Dashboard の Cron integration を有効にし、SQL Editor で次を一度実行して 1 時間ごとの job を登録してください。

```sql
select cron.schedule(
  'cleanup-expired-shared-data-hourly',
  '15 * * * *',
  $$ select * from private.cleanup_expired_shared_data(); $$
);
```

手動で cleanup の結果を確認する場合は、SQL Editor で次を実行します。

```sql
select * from private.cleanup_expired_shared_data();
```

この DB 制限は匿名 ID 単位です。ブラウザデータの削除等により新しい匿名 ID を取得する自動試行には Turnstile を併用し、広く外部公開する運用へ移る場合は上位のレート制限も検討してください。
終了通知を取り逃した端末の再接続復帰は、終了済みセッションが cleanup で削除されるまでの保持期間内に限り判定できます。

## Rejoin Procedure

このアプリでは「同じ端末の接続復帰」と「匿名 ID を失ったゲストの端末移管」は
異なる操作です。

### Case A: 同じゲスト端末で画面を閉じた、または通信が切れた

ブラウザのサイトデータが残っている場合、匿名 ID は変わりません。
この場合は再参加申請を行いません。

1. 参加していたものと同じブラウザ、同じブラウザプロファイルでアプリを開く。
2. 元の4桁参加コードを入力する。
3. `参加する` を押す。
4. 以前と同じ参加端末権限で Civilization 共有盤面へ戻ることを確認する。

`再参加を申請` を押すと、現在も有効な参加者が自分自身の移管を申請することになるため、
`このブラウザは既に参加中です` として拒否されます。

### Case B: ホストがタブを閉じた、または再読込した

セッション作成時のブラウザ保存領域と匿名認証セッションが残っている場合、入口に
`開催中のセッションがあります` が表示されます。

1. 作成時と同じブラウザ、同じブラウザプロファイルでアプリを開く。
2. `セッションに戻る` を押す。
3. ホスト権限のまま待機ロビーまたは Civilization 共有盤面へ戻ることを確認する。

参加コードの平文は DB に保存しません。復帰表示用の参加コードとセッション ID は
このブラウザにのみ保存し、セッション終了時に削除します。ブラウザ保存領域または匿名
認証情報を失ったホストは復帰できません。

### Case C: ゲストが別端末または別ブラウザへ移る

別端末、別ブラウザ、別ブラウザプロファイル、またはサイトデータ消去後は、
新しい匿名 ID になります。この場合のみホスト承認による端末移管を使用します。
`ゲスト名の端末を移管` ボタンは、先に通常参加済みの旧ゲストが存在する場合だけ表示されます。
ホストしか参加していないセッションでは移管元が存在しないため、申請には `却下` のみが表示されます。

1. 旧ゲスト端末は参加したまま、操作確認用に残しておく。
2. 新しいゲスト端末でアプリを開く。
3. 新しい端末が過去に同じセッションへ参加していないことを確認する。
4. 元の4桁参加コードを入力する。
5. `参加する` ではなく `再参加を申請` を押す。
6. `ホストの承認待ちです` が表示されることを確認する。
7. ホスト端末の Civilization 共有盤面で `申請を更新` を押す。
8. 表示された申請に対し、移管元となる `ゲスト名の端末を移管` を押す。
9. 新ゲスト端末で `承認状態を確認` を押す。
10. 新ゲスト端末が Civilization 共有盤面へ入り、値を操作できることを確認する。
11. 旧ゲスト端末で値を変更し、権限失効により拒否されることを確認する。

### Verification Browser Layout

同じ通常ウィンドウの別タブは認証情報を共有するため、端末移管の確認には使えません。
以下のように、3つの独立したブラウザ保存領域を用意してください。

| 役割 | 推奨する開き方 |
| --- | --- |
| ホスト | Chrome の通常ウィンドウ |
| 旧ゲスト | Edge、または Chrome の別プロファイル |
| 新ゲスト | Chrome のシークレットウィンドウ（まだこのセッションで使っていない場合） |

既にシークレットウィンドウを旧ゲストに使用している場合、同時に開いた別の
シークレットウィンドウは同じ保存領域を共有します。その場合は Edge または別プロファイルを
新ゲストとして使用してください。

## Commands

```sh
npm run dev
npm run build
npm test
```

匿名認証は、セッション作成、参加または再参加申請の実行時に自動で行います。
URL または Publishable Key の値は画面へ表示しません。
