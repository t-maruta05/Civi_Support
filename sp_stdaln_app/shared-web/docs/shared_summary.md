# 共有版 MVP 作業サマリー

## 到達点

既存のローカル専用 `Civilization Counter` MVP とは分離して、複数端末が同じ盤面を操作する共有版プロジェクトを `shared-web/` に作成した。
2026年5月27日時点で、以下の実装および公開環境での確認範囲を共有版 MVP とする。

- 共有版は Vite + React + JavaScript と Supabase を使用する通常の Web アプリである。
- ローカル版の PWA / Service Worker / 盤面保存データは共有版へ引き継がない。ホスト復帰に必要なセッション ID と参加コードだけは同一ブラウザに保存する。
- Supabase Auth の匿名ユーザーを接続端末の識別に利用し、PostgreSQL RPC で状態変更を確定する。
- Supabase Realtime private Broadcast で、確定した状態を参加端末へ通知する。
- ゲーム盤面上のプレイヤーと、盤面を操作する参加端末は別概念として管理する。

詳細な仕様は [spec2.md](./spec2.md)、共有版のセットアップと動作確認手順は
[`shared-web/README.md`](../shared-web/README.md) を参照する。

## 構成

| 項目 | 内容 |
| --- | --- |
| 共有版ソース | `shared-web/` |
| フロントエンド | Vite + React + JavaScript |
| バックエンド | Supabase Database / Auth / Realtime |
| 認証 | Anonymous Sign-ins + Cloudflare Turnstile |
| 状態の正本 | `sessions.state_json` と `sessions.revision` |
| 更新方法 | 許可済み操作のみを受け付ける PostgreSQL RPC |
| 通知方法 | private Broadcast channel |
| PWA / オフライン | 共有版では対象外 |

## 実装済み機能

### セッションと参加管理

- ホストは参加者名と接続端末上限を指定してセッションを作成できる。
- 参加コードはランダムな数字 `4` 桁で、平文はホストへの作成結果および入力済みゲストの端末状態として表示し、DB にはハッシュのみ保存する。
- ゲストは参加コードと参加者名で参加できる。参加者名が空の場合は既定名を割り当てる。
- 参加済みゲストは待機ロビーおよびゲーム中に入力済みのセッション番号を確認できる。
- 同じ匿名端末が `10` 分以内に誤った参加コードを `5` 回入力した場合、参加および再参加申請を `60` 秒間待機させる。
- 同じ匿名 ID からの参加・再参加コード照合を DB 内で直列化し、並行リクエストによる失敗回数の取りこぼしを防ぐ。
- 新規参加受付は作成から `3` 分間、かつ接続端末上限に達するまでとする。
- 接続端末上限はホストを含む `1` から `8` 台、ゲームプレイヤー数は `1` から `4` 人として別に設定する。
- 待機ロビーでホストがゲームプレイヤー数を選択し、ゲームを開始する。
- ホストは参加済み端末の表示名一覧を確認できる。
- ホストはタブを閉じても、同じブラウザで `セッションに戻る` を押して権限を維持したまま復帰できる。

### 再参加と権限移管

- 同じ匿名認証セッションが残る端末は、参加コードを再入力して従来の権限で復帰できる。
- 別端末またはブラウザデータ消去後のゲストは、再参加申請を送信できる。
- ホストは既存のゲスト端末を移管元として選択し、新しい端末へ表示名と操作権限を移管できる。
- 移管済みの旧ゲスト端末は、その後の RPC 操作を拒否される。
- ホストの匿名認証セッションを失った場合の復旧は現段階では対象外である。

### セッション終了

- ホスト専用の `セッションを終了して戻る` ボタンを待機ロビーとゲーム画面に追加した。
- 終了前に確認を表示し、確定後はホストを入口画面へ戻す。
- ホスト終了時は private Broadcast で終了状態を通知し、購読中のゲストも追加操作なしに入口画面へ戻す。
- 終了 Broadcast を通信断中に取り逃したゲストも、終了済みデータ保持期間内であれば、再接続時の状態取得 RPC で終了を確認し入口画面へ戻せるようにした。
- 終了済みセッションへの参加、再参加および状態操作は拒否される。

### Civilization 共有盤面

ゲーム開始後は、同期検証用カウンターではなく Civilization 用プレイヤーカードを表示する。

| 領域 | 管理項目 |
| --- | --- |
| ターン開始ボーナス | 文化点、商業点 |
| 共通生産ボーナス | 共通生産値 |
| 輸送 | 開拓隊ごとの商業点、生産点、文化力 |
| 郊外産出 | 首都 / 第一 / 第二の文化力、商業力、基礎生産力、隊商、建設計画 |
| 軍隊 & 開拓隊 | 移動力、スタック、戦闘ボーナス |

- プレイヤー名および文明をカード上で編集できる。
- 文明が `ローマ` の場合のみ、輸送に `開拓隊 3` を表示して操作できる。
- 数値操作は全参加端末が実行できる。
- 隊商および建設計画はチェック操作で更新できる。
- 移動力とスタックの下限は `2`、その他の数値下限は `0` とする。
- 戦闘ボーナスは `2` ずつ増減する。
- 都市ごとの生産点、文化点、および商業点合計を画面上で算出表示する。
- `image/civbg_.html` を参照した濃紺・金色基調のカード表示へ調整した。
- スタンドアロン版と同じ Game-icons.net 由来の項目アイコンを共有盤面にも表示する。

### 同期処理

- 状態変更はクライアントから任意 JSON を送らず、RPC の allow-list に含まれる操作のみを送信する。
- RPC が DB 状態と `revision` を更新し、DB 側から private Broadcast を送信する。
- クライアントはイベント受信時に新しい `revision` の状態を画面へ反映する。
- クライアントは操作 RPC の応答についても `revision` を比較し、より新しい Broadcast 状態を古い応答で上書きしない。
- private channel の購読前に匿名認証トークンを Realtime へ明示設定する処理を追加した。
- 購読成立時に DB 正本を再取得し、購読直前に発生した更新の取りこぼしを補正する。

## セキュリティ方針

- ブラウザへ設定するキーは Supabase Publishable Key のみとし、Secret Key / `service_role` key は扱わない。
- 実際のプロジェクト URL、API キー、認証情報は本文書およびソースへ記録しない。
- private Broadcast の購読は、有効な `session_members` に登録された認証ユーザーへ限定する。
- 終了済みセッションでは既存メンバーが最終終了通知を受けるための購読権限だけを維持し、状態操作および再参加は拒否する。
- 状態変更通知の送信は DB 処理が行い、ブラウザからの直接 Broadcast 送信は許可しない。
- Supabase との通信は HTTPS / WSS の外向き通信であり、利用端末や会場ルーターに待ち受けポートを設けない。
- `4` 桁コードは総当たりに弱いため、対面での短時間利用を前提とし、匿名端末単位の軽量な試行制限を追加した。さらに Cloudflare Turnstile を新規匿名認証時に適用し、匿名 ID の大量作成を自動化する試行を抑止する。
- Turnstile Sitekey は公開フロントエンド設定として扱い、Secret key は Supabase Dashboard の CAPTCHA protection 設定だけに登録する。

## 匿名 ID 制限と cleanup

- 同一匿名ホスト ID で保持できる未終了セッションを `1` 件に制限した。
- 同一匿名ホスト ID のセッション作成を、終了済みを含めて直近 `1` 時間に `3` 件までに制限した。
- `sessions.ended_at` と `private.cleanup_expired_shared_data()` を追加した。
- cleanup は、放置された `waiting` セッションを `1` 時間、長時間継続した `active` セッションを `24` 時間で終了通知付きで終了する。
- 終了後 `1` 時間を超えたセッションと、孤立して `24` 時間を超えた匿名 Auth ユーザーを削除対象とした。
- 定期 cleanup は Supabase Cron で `1` 時間ごとに登録する運用とした。

この制限だけでは新しい匿名 ID の大量作成まで抑止しないため、公開配信では実装済みの Cloudflare Turnstile と併用する。運用状況によっては追加のレート制限が残る対策候補である。

## Migration

共有版の Supabase migration は次の順で構成されている。

| Migration | 内容 |
| --- | --- |
| `202605260001_create_shared_sessions.sql` | セッション、メンバー、匿名参加、private Broadcast 認可、初期同期検証 |
| `202605260002_host_approved_rejoin.sql` | ゲストの再参加申請とホスト承認による権限移管 |
| `202605260003_separate_members_from_game_players.sql` | 参加端末とゲームプレイヤーの概念分離、ロビーとゲーム開始 |
| `202605260004_end_session.sql` | ホストによるセッション終了 |
| `202605260005_shared_civilization_board.sql` | Civilization 初期盤面、数値操作、チェック操作 |
| `202605260006_updated_board_layout.sql` | 更新デザイン対応、プレイヤー名・文明編集、ローマの第3開拓隊 |
| `202605270007_four_digit_join_code.sql` | 参加コードの4桁化と参加・再参加検証の更新 |
| `202605270008_limit_join_code_attempts.sql` | 不正な参加コード照合への匿名端末単位の一時制限 |
| `202605270009_broadcast_session_end.sql` | 終了通知の Broadcast とゲストの即時復帰対応 |
| `202605270010_limit_session_creation_and_cleanup.sql` | 匿名ホスト ID 単位の作成制限、終了時刻、期限切れデータ cleanup |
| `202605270011_load_ended_session_state.sql` | 終了通知を取り逃した既存参加端末向けの終了状態取得 RPC |
| `202605270012_serialize_join_code_attempts.sql` | 同一匿名 ID の参加・再参加照合を直列化する試行制限補強 |
| `202605270013_resume_host_session.sql` | 保存済みセッション ID による同一ブラウザのホスト復帰 RPC |

確認済みの状況:

- Anonymous Sign-ins と private channel 前提の Supabase 接続設定はユーザー側で実施済みである。
- Cloudflare Pages 公開先は `civilization-board-shared-web.pages.dev` であり、Turnstile Sitekey の配信と Supabase CAPTCHA protection の有効化はユーザー側で確認済みである。
- セッション作成、参加、再参加承認およびホストによる終了操作はユーザー側で動作確認済みである。
- `013` 適用後のホスト復帰は、公開環境で新規セッションのタブを閉じ、同じブラウザからホストとして再参加できることをユーザー側で動作確認済みである。

## 主な成果物

| ファイル | 内容 |
| --- | --- |
| `shared-web/src/App.jsx` | セッション入口、ロビー、再参加管理、終了操作、Civilization 共有盤面 UI |
| `shared-web/src/lib/supabaseClient.js` | Supabase クライアント初期化と公開 Turnstile Sitekey 設定 |
| `shared-web/src/lib/sharedSession.js` | Turnstile token 付き匿名認証、RPC 呼び出し、private Broadcast 購読、最新状態取得 |
| `shared-web/src/hostSessionStorage.js` | ホスト復帰用のセッション ID と参加コードのブラウザ保存 |
| `shared-web/src/sessionRules.js` | 参加コード、期限、端末上限、表示名の入力ルール |
| `shared-web/src/civilizationBoard.js` | 表示用の盤面計算とローマ固有表示判定 |
| `shared-web/src/styles.css` | 共有版画面および Civilization カードのデザイン |
| `shared-web/supabase/migrations/` | Supabase テーブル、RLS、RPC、同期処理の定義 |
| `shared-web/test/sessionRules.test.js` | セッション入力ルールのユニットテスト |
| `shared-web/test/civilizationBoard.test.js` | 生産・文化・商業計算とローマ表示のユニットテスト |
| `shared-web/test/hostSessionStorage.test.js` | ホスト復帰情報の保存・破棄のユニットテスト |
| `docs/spec2.md` | 共有版の仕様とフェーズ計画 |

## 現時点の対象外・残課題

- 値リセットの共有 RPC（必要性を再評価してから実装する）
- ホスト匿名認証セッション喪失時の復旧
- 必要に応じた上位レート制限

プレイヤー削除は誤操作防止のため提供せず、プレイヤー数を誤った場合はホストが
セッションを終了して再作成する。共有版の Undo / Redo も実利用上不要として実装対象外とする。

## 検証状況

最新の共有版ソースに対して以下を確認した。

- `npm test`: 成功（`19` 件）
- `npm run build`: 成功
- `npm run lint`: `shared-web/package.json` にスクリプトが未定義のため実行対象外

新しい Supabase プロジェクトへ MVP を展開する場合は、`001` から `013` までの migration を順に SQL Editor へ適用する。`010` 適用後は Supabase Cron で cleanup job も登録する。公開環境では、4桁番号の表示、試行制限、作成制限、ホスト・ゲスト操作の即時同期、終了時のゲスト復帰、終了通知欠落後の再接続復帰、およびホストがタブを閉じた後の同一ブラウザ復帰を確認対象とする。
