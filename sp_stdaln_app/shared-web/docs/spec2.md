# 共有版アプリ検証仕様: オンラインセッション

## 目的

既存の `Civilization Counter` MVP の画面およびゲーム管理要件を基に、複数端末で同一ゲーム状態を共有するオンライン版アプリケーションの検証仕様を定義する。

- ホストは共有セッションを作成できる。
- ゲストは参加コードを入力してセッションへ参加できる。
- ホストとゲストの双方が値を操作でき、確定した更新を全参加端末へ反映する。
- 共有版はローカル専用 MVP と分離した別プロジェクト、別ビルド成果物として作成する。
- ゲーム盤面上のプレイヤーと、盤面を操作する接続端末を別概念として扱う。ホストと参加済みゲストは開始後に全プレイヤーの UI を操作できる。
- 接続端末上限はホストを含む `1` から `8` 台とし、ゲームプレイヤー数 `1` から `4` 人とは独立して設定する。

本書は共有版の実装前検証計画であり、既存ローカル版 MVP の現行仕様は [spec.md](./spec.md) に記載する。

## プロジェクト分離方針

- 共有版の実装ディレクトリは `shared-web/` とし、ビルド成果物は `shared-web/dist/` に生成する。
- 既存のローカル版 MVP は、PWA / Service Worker / `localStorage` 保存を持つ単独利用アプリとして維持する。
- 共有版は Supabase 接続を前提とした通常の React Web アプリとして、新しいプロジェクトで作成する。
- 共有版には PWA Manifest、Service Worker、オフライン起動、ローカル版保存データの移行を要件として含めない。
- 共有版の状態の正本は Supabase 上のセッション状態とし、既存ローカル版との実行時連携は行わない。
- ホストの同一ブラウザ復帰に限り、セッション ID と参加コードをブラウザ保存領域へ保持する。盤面状態は保存しない。
- Civilization の画面構成、計算ルール、アイコン素材は共有版へ再利用できるが、ビルドおよびデータ管理は分離する。

## 採用技術

### 共有版フロントエンド

- Vite + React + JavaScript を使用する。
- Supabase クライアント SDK を使用して Auth、RPC、Realtime Broadcast へ接続する。
- PWA 用プラグインおよび Service Worker 登録は共有版へ導入しない。

### Supabase の役割

共有セッションのバックエンドとして **Supabase** を採用する。

Supabase は任意のアプリケーションサーバーを自由に動かす VPS ではなく、以下を提供する管理済みバックエンドサービスである。

| 機能 | 本機能での用途 |
| --- | --- |
| PostgreSQL Database | セッション、参加者、現在状態、操作履歴の保存 |
| Auth | 端末ごとの匿名ユーザー認証 |
| Row Level Security (RLS) | セッション参加者だけに読み書き・購読を許可 |
| Realtime Broadcast | 確定した状態変更を参加端末へ低遅延配信 |
| Database Function (RPC) | セッション作成、参加、操作適用の検証と確定 |

### 無料利用の前提

2026 年 5 月時点の公式料金表では、Supabase Free Plan に PostgreSQL Database、Anonymous Sign-ins、Realtime が含まれる。

検証用途で関係する Free Plan の主な枠は以下のとおりである。

| 項目 | Free Plan |
| --- | --- |
| アクティブプロジェクト | 最大 2 |
| データベース容量 | 500 MB / プロジェクト |
| 月間アクティブユーザー | 50,000 |
| Realtime 同時ピーク接続 | 200 |
| Realtime メッセージ | 月間 2,000,000 |
| Broadcast 最大メッセージサイズ | 256 KB |

数人が同時利用するボードゲーム検証では十分な範囲と想定する。ただし、Free Plan のプロジェクトは 1 週間利用がない場合に休止されるため、常時利用や配布用途へ移行する際は再評価する。

## HTTPS と証明書

### Supabase との通信

Supabase の標準プロジェクト URL は、以下の形式で Supabase が提供する HTTPS / WSS 接続先である。

```text
https://<project-ref>.supabase.co
wss://<project-ref>.supabase.co/realtime/...
```

- React アプリから Supabase へ接続するために、利用者が TLS 証明書を取得する必要はない。
- Supabase 標準ドメインの証明書および外部公開ポートは Supabase が管理する。
- ホスト端末や会場ルーターに外部向け待ち受けポートを開放しない。
- 端末は Supabase に対して HTTPS / WSS の外向き接続だけを行う。

Supabase に独自ドメインを設定する場合は有料追加機能となる。独自ドメインの証明書は Supabase 側で発行・管理されるため、本検証では利用しない。

### 共有版 Web アプリの配信

Supabase 通信とは別に、共有版の HTML / JavaScript / CSS / アイコンはブラウザがアクセスできる Web 配信先から提供する。

- ローカル開発時は `localhost` で動作確認できる。
- 外部サーバーを利用する共有版をスマートフォンへ提供する際は、通信内容の改ざんや Supabase 接続設定の差し替えを防ぐため、Web アプリも HTTPS で配信する。
- オンライン検証時は、共有版 Web アプリを HTTPS 対応の静的ホスティングへ配置する方針とする。
- 静的ホスティングの選定およびデプロイ設定は、下記の候補を基に Phase S1 着手時に確定する。

## 共有版 Web アプリのホスティング

### 役割

共有版では、画面を配信する静的ホスティングと、状態共有を担う Supabase を別のサービスとして利用する。

```text
スマートフォン
  |-- HTTPS --> 静的ホスティング: index.html / JS / CSS / アイコン
  |-- HTTPS/WSS --> Supabase: 認証 / DB / RPC / Realtime Broadcast
```

静的ホスティングは共有版プロジェクトで `npm run build` により生成される `dist/` を HTTPS で配信するサービスである。ブラウザはこの URL から Web アプリを読み込み、その JavaScript が Supabase へ接続する。

- 静的ホスティング上で独自の Node.js サーバーを起動する必要はない。
- 提供される標準サブドメインを利用する限り、独自ドメインの購入も TLS 証明書の取得も不要である。
- Supabase Publishable Key は Vite のビルド時設定として渡すが、最終的にはブラウザへ配信される公開値である。Secret Key は静的ホスティングの設定にも登録しない。

### 第一候補: Cloudflare Pages

Phase S1 の共有版 Web アプリ配信先は **Cloudflare Pages** を第一候補とする。

理由:

- GitHub または GitLab リポジトリと連携し、push ごとに自動ビルド・配信できる。
- React (Vite) の公式設定例が `npm run build` / `dist` であり、現在のプロジェクト構成に一致する。
- `*.pages.dev` の公開 URL を利用でき、証明書を個別に管理せずスマートフォンから HTTPS で共有版を利用できる。
- Free Plan は月 500 ビルド、1 ファイル 25 MiB、1 サイト 20,000 ファイルまでの制限で、本アプリの検証には十分と見込む。
- 将来独自ドメインを追加する場合も、Cloudflare は有効化したドメインに対する無料の公開 TLS 証明書を発行・更新する。

設定案:

| Cloudflare Pages 設定 | 値 |
| --- | --- |
| Framework preset | React (Vite) |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Production branch | 利用する Git リポジトリの本番ブランチ |
| `VITE_SUPABASE_URL` | Supabase 標準プロジェクト URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase Publishable Key |

### 代替候補

| サービス | 特徴 | 本アプリでの判断 |
| --- | --- | --- |
| Netlify | `*.netlify.app` URL と無料 HTTPS、自動証明書更新、Vite 配信と環境変数に対応 | Cloudflare Pages と同様に適用可能 |
| Vercel | デプロイされたドメインへ自動的に SSL 証明書を発行し、ビルド環境変数に対応 | React 配信には利用可能だが、本検証で特に優先する理由はない |
| GitHub Pages | `github.io` URL は HTTPS 配信可能 | 単純な静的配信は可能だが、環境設定やプレビュー運用では Pages 専用サービスを優先する |

静的ホスティングはデータベースやセッションサーバーではない。Cloudflare Pages を採用した場合でも、共有データと Broadcast の責任は引き続き Supabase に置く。

## セキュリティ方針

### 守る対象

ゲームデータ自体の機密性は高くないが、以下を防止する。

- 参加していない第三者によるセッションの閲覧または操作
- 推測可能な参加コードによる乱入
- 不正な payload による状態破壊
- 公開キーまたは匿名認証 API の乱用による利用枠消費
- ブラウザへ高権限キーを埋め込む事故

### キー管理

- Web アプリに設定する Supabase キーは `sb_publishable_...` 形式の Publishable Key のみとする。
- `sb_secret_...` および legacy `service_role` key はブラウザ、リポジトリ、公開設定へ含めない。
- Publishable Key は公開クライアント用の識別子であり、権限制御は Auth と RLS で行う。
- 実際のプロジェクト URL やキーはソース管理対象外の環境設定として扱う。本文書には実値を記録しない。

### 認証

- ホストおよびゲストは Supabase Auth の Anonymous Sign-ins で認証する。
- ユーザー登録フォームや個人情報入力は設けない。
- 匿名ユーザーであっても JWT と `auth.uid()` により端末単位で参加権限を判定する。
- 匿名サインインの悪用抑止として Cloudflare Turnstile を使用し、新規匿名認証時に限り検証トークンを Supabase Auth へ渡す。既存の匿名認証セッションを再利用する接続復帰では再要求しない。
- Turnstile Sitekey はブラウザへ配信する公開設定とし、Turnstile Secret key は Supabase Dashboard の CAPTCHA protection 設定のみに登録してブラウザまたはリポジトリへ含めない。

### Realtime 認可

- Broadcast channel は **private channel** とする。
- Supabase Realtime Settings の public access は無効化する。
- `realtime.messages` に RLS policy を設定し、失効していない `session_members` に登録されたユーザーだけが対象セッションの Broadcast を受信できるようにする。終了済みセッションでも最終終了通知を受信するための購読権限と、通知を取り逃した端末が終了を判定するための状態取得 RPC だけは維持する。状態操作および再参加は拒否する。状態変更通知の送信はデータベース処理が行い、クライアントからの直接送信は許可しない。
- チャネルトピックは、参加済みユーザーへ返される内部セッション ID に基づく形式とする。

```text
session:<session-id>
```

### 参加コード

- 参加コードはスマートフォンで入力しやすい、先頭の `0` を含み得るランダムな数字 4 桁とする。
- ホストがセッションを作成した時点で参加コードを表示し、対面でゲストに共有する。参加済みゲストも、入力した参加コードをセッション番号として画面上で確認できる。
- データベースには参加コードの平文を保存せず、比較用ハッシュを保存する。
- 新規ゲストの参加受付期間は、セッション作成から `3` 分間とする。
- ホストはセッション作成時に接続端末上限を選択し、その台数をホストを含む最大メンバー数 `max_members` として保存する。
- ホストはセッション作成後の待機ロビーでゲームプレイヤー数を選択し、`ゲーム開始` を実行して新規盤面を作成する。
- ゲストは参加時に参加者名を入力できる。空文字の場合は `Guest N` を割り当てる。参加者名はゲーム盤面上のプレイヤー名とは無関係である。
- `3` 分を経過する前でも、最大メンバー数へ到達した時点で新規参加受付を終了する。
- 新規参加受付の終了後は、正しい参加コードが入力されても、新しい匿名ユーザー ID の参加リクエストを拒否する。
- 参加コードを用いたメンバー追加は、RLS を迂回して自由に表を読ませるのではなく、権限を限定した RPC で検証する。
- 参加または再参加申請で同じ匿名ユーザー ID が `10` 分以内に `5` 回、不正な参加コードを入力した場合は、その ID からの両操作を `60` 秒間待機させる。正しいコードで参加または再参加申請が成立した場合は失敗履歴を消去する。
- 同じ匿名ユーザー ID の参加および再参加コード照合は DB トランザクション内で直列化し、並行リクエストで試行制限を回避できないようにする。

### セッション作成制限とクリーンアップ

公開画面からのセッション乱立により Supabase の無料枠を消費しないよう、検証段階では匿名 Auth ユーザー ID 単位で次を制限する。

- 同一の匿名ホスト ID が同時に保持できる未終了セッションは `1` 件までとする。
- 同一の匿名ホスト ID によるセッション作成は、終了済みを含めて直近 `1` 時間に `3` 件までとする。
- 制限判定は `create_shared_session` RPC 内で行い、ブラウザから回避できない DB 側の判定とする。
- Supabase Cron から cleanup 関数を `1` 時間ごとに実行する。
- `waiting` のまま作成から `1` 時間を超えたセッション、および `active` のまま作成から `24` 時間を超えたセッションは cleanup で `ended` とし、参加端末へ終了通知を送信する。
- `ended` となってから `1` 時間を超えたセッションは、関連する参加者・再参加申請データとともに削除する。
- 参加セッションに紐づかず、作成から `24` 時間を超えた匿名 Auth ユーザーは cleanup で削除する。

DB の試行制限は同一の匿名 ID による反復利用を対象とし、新規匿名 ID 作成の自動化抑止には Cloudflare Turnstile を併用する。分散アクセス等を完全には防げないため、運用状況に応じて上位レート制限を追加する。

### 再参加

- Anonymous Sign-ins の認証セッションが同じブラウザに残っている端末は、従来どおり同じ参加端末権限として接続復帰できる。
- ブラウザデータ消去、ブラウザ変更または端末変更により匿名ユーザー ID を失ったゲストは、参加コードを入力して再参加申請を送信できる。
- 再参加申請は、新規参加受付の `3` 分期限が過ぎた後または最大メンバー数へ到達した後でも送信できる。
- 申請した端末は、ホストが既存ゲスト端末からの権限移管を承認するまで、盤面の閲覧、操作および private Broadcast 購読を行えない。
- ホストが承認した場合、選択されたゲスト端末に紐づく旧匿名ユーザー ID の操作権限を失効させ、新しい匿名ユーザー ID へ表示名と操作権限を移管する。ゲーム盤面上のプレイヤーおよび状態データは変更しない。
- ホストの認証セッション自体を失った場合の復旧は、本検証の対象外とする。ホストはセッション中にブラウザ保存領域を消去しない運用とする。
- ホストがタブを閉じた場合は、作成時と同じブラウザに保存したセッション ID を用いてホスト権限を RPC で検証し、保存した参加コードを表示用に復元して復帰できる。
- セッションがホストにより終了された場合は、接続復帰および再参加申請を拒否する。
- 数字 4 桁コードは推測可能性が高いため、本検証は対面・短時間利用を前提とする。匿名ユーザー ID 単位の短時間制限と Cloudflare Turnstile を併用し、必要に応じて上位のレート制限を追加する。

#### 操作区分

| 状況 | ゲスト操作 | ホスト承認 |
| --- | --- | --- |
| 同じブラウザで再読込、画面を閉じた後の復帰、短時間の通信断 | 参加コードを入力して `参加する` | 不要 |
| 別端末、別ブラウザ、別プロファイル、またはサイトデータ消去後の復帰 | 参加コードを入力して `再参加を申請` | 必要 |
| 参加中のブラウザで誤って `再参加を申請` | 申請を拒否し、通常参加を案内する | 不要 |

ホスト承認による再参加は、既存の参加済みゲスト端末の権限を新端末へ移管する操作であり、
新規プレイヤーの追加を承認する操作ではない。移管元となる有効なゲスト端末が存在しない
場合、ホストは申請を承認できず、却下のみを行える。

端末移管の動作確認では、ホスト、移管前ゲスト、移管先ゲストで独立した
ブラウザ保存領域を使用する。同じ通常ブラウザの別タブは匿名認証セッションを
共有するため、移管先端末として扱えない。

## 通信と状態管理

### 基本方針

画面更新の通知には Supabase Realtime **Broadcast** を使用する。ただし、参加端末が盤面全体を直接 Broadcast して確定状態とする実装は採用しない。

値を変更する処理は以下の流れとする。

1. クライアントが許可された操作コマンドを RPC へ送信する。
2. RPC が認証、参加権限、セッション状態、操作内容を検証する。
3. RPC が PostgreSQL 上の現在状態を更新し、`revision` を進める。
4. データベース側から private Broadcast で確定結果または新しい状態を通知する。
5. 各クライアントが通知された `revision` と状態を反映する。

この構成では、外部通信には RPC の HTTPS リクエストと Realtime の WSS Broadcast を利用する。

### 送信可能な操作

初期検証で共有対象とする操作は、現在の Civilization 画面の状態変更操作とする。

| 操作 | 例 |
| --- | --- |
| ゲーム開始 | プレイヤー数を指定して初期状態を作成 |
| プレイヤー名編集 | `Player 1` を任意名称へ変更 |
| 文明変更 | 文明セレクトの変更 |
| 数値増減 | 生産点、商業点、移動力等の `+` / `-` |
| チェック切替 | 隊商、建設計画 |
| 値リセット | 数値とチェックを初期状態へ戻す |

RPC は操作種別と対象フィールドを allow-list で検証し、任意の JSON パス書き換えや盤面全体の無条件上書きは許可しない。
プレイヤー削除は誤操作の影響が大きいため提供しない。プレイヤー数を誤って開始した場合は、
ホストがセッションを終了し、新しいセッションを作成する。

### 再接続と同期

Broadcast は即時通知のために使用し、永続的な正本はデータベースの `sessions.state_json` とする。

- 新規参加時は現在状態を取得してから Broadcast を購読する。
- 通信断から復帰した場合は現在状態と `revision` を再取得する。
- 終了通知を取り逃した既存参加端末は、終了済みデータの保持期間内であれば、再接続時の状態取得 RPC で `ended` を確認し、入口画面へ戻る。
- 受信したイベントの `revision` が飛んでいる場合は、現在状態を再取得して同期を復旧する。
- Broadcast と操作 RPC 応答のどちらも、現在保持する `revision` より新しい状態だけを反映する。
- 共有版では端末上の永続保存を正本として使用せず、Supabase 上のセッション状態を正本とする。

## データモデル案

### `sessions`

| カラム | 内容 |
| --- | --- |
| `id` | 内部セッション ID |
| `host_user_id` | ホストの `auth.uid()` |
| `join_code_hash` | 参加コードのハッシュ |
| `max_members` | ホストを含む接続端末上限（`1` から `8`） |
| `game_player_count` | ゲーム開始時に選択した盤面プレイヤー数（`1` から `4`） |
| `join_deadline` | 新規ゲスト参加を受け付ける期限（作成から 3 分） |
| `state_json` | 現在の Civilization ボード状態 |
| `revision` | 状態更新の連番 |
| `status` | `waiting` / `active` / `ended` |
| `ended_at` | 終了時刻。cleanup の保持期限判定に使用 |
| `created_at` | 作成日時 |

### `session_members`

| カラム | 内容 |
| --- | --- |
| `session_id` | セッション ID |
| `user_id` | 参加者の `auth.uid()` |
| `role` | `host` / `guest` |
| `display_name` | ホストが確認する参加端末の表示名 |
| `member_index` | 参加端末の表示順 |
| `joined_at` | 参加日時 |
| `revoked_at` | 端末権限が移管された場合の失効日時 |

ゲーム盤面上のプレイヤーは、`sessions.state_json.players` に格納する。既存の検証用
`session_players` 表は migration 互換のため内部に残すが、新仕様上のゲームプレイヤー
または参加端末の正本としては扱わない。

### `rejoin_requests`

| カラム | 内容 |
| --- | --- |
| `id` | 再参加申請 ID |
| `session_id` | 対象セッション ID |
| `requesting_user_id` | 申請端末の新しい `auth.uid()` |
| `requested_display_name` | 申請端末が入力した識別用名称 |
| `replaced_user_id` | 承認時に権限を失効させる旧ゲスト端末の `auth.uid()` |
| `status` | `pending` / `approved` / `rejected` |
| `requested_at` | 申請日時 |
| `reviewed_at` | 承認または却下日時 |

### `join_code_attempt_limits`

| カラム | 内容 |
| --- | --- |
| `user_id` | 試行制限対象となる匿名ユーザー ID |
| `failed_count` | 現在の `10` 分窓内の不正コード照合回数 |
| `window_started_at` | 試行回数を集計する時間窓の開始日時 |
| `blocked_until` | 参加および再参加申請を待機させる期限 |
| `updated_at` | 最終更新日時 |

## Undo / Redo 方針

### 共有版の方針

既存 MVP に存在する `戻す` / `進む` は、共有版では実装しない。

理由:

- 共有状態では他参加者の操作が途中に挟まる。
- 数値の誤操作は反対側の `+` / `-` 操作で訂正できる。
- 共有状態の操作履歴や競合処理を MVP に追加する複雑さに対して、実利用上の効果が小さい。

## 実装フェーズ

### Phase S1: Supabase 接続とセッション同期の検証

#### 実装対象

- Supabase プロジェクトを作成し、Free Plan の範囲で検証する。
- Anonymous Sign-ins を有効化する。
- Cloudflare Turnstile を `civilization-board-shared-web.pages.dev` 用に構成し、新規匿名認証時の CAPTCHA token 送信を実装する。
- `sessions`、`session_members` および `rejoin_requests` の最小テーブルを用意する。
- ホストが参加者名と接続端末上限を指定して共有セッションを作成し、ランダムな数字 4 桁の参加コードを表示できる UI を追加する。
- ゲストが参加コードと参加者名で待機ロビーへ参加できる UI を追加する。
- 参加済みゲストが待機ロビーおよびゲーム中にセッション番号を確認できる UI を追加する。
- ホストが参加端末名を確認し、ゲームプレイヤー数を選択してゲーム開始できる UI を追加する。
- ホストが確認操作を経てセッションを終了し、入口画面へ戻れる UI を追加する。
- ホストがタブを閉じた後も、同一ブラウザで開催中セッションへ戻れる UI とホスト権限検証 RPC を追加する。
- ホストがセッションを終了した場合、参加中のゲストにも通知し、追加操作なしに入口画面へ戻す。
- 新規参加は作成から `3` 分以内かつ定員到達前に限り受け付ける。
- 不正な参加コードの連続照合を匿名ユーザー ID 単位で一時制限し、参加画面に待機条件を案内する。
- 同一匿名ユーザー ID の参加・再参加照合を直列化し、同時照合による失敗回数の取りこぼしを防ぐ。
- 認証セッションを維持した既存端末の接続復帰を受け付ける。
- 匿名ユーザー ID を失ったゲストの再参加申請と、ホストによる既存ゲスト端末からの承認・権限移管を実装する。
- private Broadcast channel の購読を実装する。
- ゲーム開始時に、既存 MVP に準じた Civilization プレイヤー盤面を新規生成する。
- 生産・商業・輸送・軍隊関連の数値増減、および隊商 / 建設計画の切替を RPC 経由で更新し、全端末へ反映する。
- プレイヤー名と文明を RPC 経由で編集可能とし、ローマでは第3開拓隊を表示・管理する。
- Broadcast 購読の成立時に DB 正本を再取得し、購読開始直前に発生した状態変更も同期する。
- 終了通知を取り逃した参加端末が、再接続時の終了状態取得により入口画面へ復帰できるようにする。
- 共有版 UI に `戻す` / `進む` を設けない。

#### 受入条件

- 2 台以上の端末が同一セッションへ接続できる。
- ホストとゲストのどちらの操作も、接続中の全端末で反映される。
- 新規ゲームでプレイヤーカードが表示され、数値下限および計算結果がローカル MVP と一致する。
- いずれかの参加端末が盤面値またはプレイヤー情報を変更した時点で、他の接続端末へ追加操作なしに反映される。
- 定員到達後または作成から `3` 分後に、新しい匿名ユーザー ID は参加できない。
- 同じ匿名ユーザー ID を保持する既存メンバーは、新規参加受付終了後も再接続できる。
- 同一ブラウザのホストは、タブを閉じた後も保存済み復帰情報からホスト権限のままセッションへ戻れる。
- 同じ匿名ユーザー ID が `10` 分以内に不正な参加コードを `5` 回入力した場合、参加および再参加申請が `60` 秒間拒否される。
- 同じ匿名ユーザー ID から参加・再参加の不正なコード照合を並行送信しても、試行制限を回避できない。
- 新しいブラウザ保存領域で匿名認証を開始する際は Turnstile token が検証され、通常の人によるアクセスは追加操作なしで認証できる。
- 匿名ユーザー ID を失ったゲストは、新規参加受付終了後も申請を送信でき、ホスト承認後に選択された旧ゲスト端末の表示名と操作権限を引き継げる。
- 権限を移管された旧端末は、それ以降の RPC 操作を拒否される。
- ホストが終了したセッションでは、以後の参加および RPC 操作を拒否する。
- ホストがセッションを終了した場合、購読中のゲスト画面は即座に入口へ戻る。
- セッションに参加していない認証ユーザーは private channel の購読および送信を拒否される。
- ブラウザへ Secret Key / `service_role` key を含めない。
- 利用端末または会場ルーターで待ち受けポートを開放しない。

### Phase S2: セキュリティと状態復旧

#### 実装対象

- 値リセットを採用する場合は allow-list RPC として追加する。
- 全操作を RPC で allow-list 検証する。
- `sessions.state_json` と `revision` を正本として管理する。
- 再読み込み、切断復帰、イベント取りこぼし時の再同期を実装する。
- 参加コード、新規参加期限、定員、終了済みセッション拒否および試行制限の追加統合テストを実装する。
- Cloudflare Turnstile の運用結果を確認し、必要であれば上位のレート制限を追加する。
- 同一匿名ホスト ID による未終了セッションを `1` 件、直近 `1` 時間の作成を `3` 件までに制限する。
- Supabase Cron から期限切れセッションと孤立した匿名ユーザーを削除する cleanup 関数を実行する。

#### 受入条件

- 不正なフィールド名、許可外の増減量、未参加ユーザーの操作が拒否される。
- 一時的に切断したゲストが、復帰後に最新盤面へ同期できる。
- 一時的に切断中に終了したゲストが、復帰後に入口画面へ戻る。
- 新規参加期限切れまたは定員到達後のセッションへ、新しいユーザー ID がホスト承認なしに参加できない。
- 終了済みのセッションへは既存メンバーも再参加または操作できない。
- 同一匿名ホスト ID は未終了セッションを重複作成できず、直近 `1` 時間で `4` 件目を作成できない。
- cleanup により期限切れセッションが終了され、保持期限を超えた終了済みデータおよび孤立匿名ユーザーが削除される。

## 既存 MVP との境界

- 既存ローカル版 MVP のソース、ビルド、保存データ、および PWA 動作は本検証によって変更しない。
- 共有版にはローカル版とのモード切替 UI を設けず、独立した Web アプリとしてアクセスする。
- 共有セッション開始時は既存ローカル盤面を引き継がず、指定人数の新規盤面で開始する。
- 共有セッション終了後の状態は端末へ保存または持ち出さない。

## 未決定事項

- 共有版 Web アプリを配信する HTTPS 対応静的ホスティングサービスの最終採用（第一候補: Cloudflare Pages）

## 参考資料

- [Supabase Pricing](https://supabase.com/pricing)
- [Supabase Database Overview](https://supabase.com/docs/guides/database/overview)
- [Supabase Realtime Limits](https://supabase.com/docs/guides/realtime/rate-limits)
- [Supabase Realtime Pricing](https://supabase.com/docs/guides/realtime/pricing)
- [Supabase Broadcast](https://supabase.com/docs/guides/realtime/broadcast/)
- [Supabase Realtime Authorization](https://supabase.com/docs/guides/realtime/authorization/)
- [Supabase Anonymous Sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous)
- [Supabase CAPTCHA Protection](https://supabase.com/docs/guides/auth/auth-captcha)
- [Supabase Cron](https://supabase.com/docs/guides/cron)
- [Supabase Custom Domains](https://supabase.com/docs/guides/platform/custom-domains)
- [Cloudflare Pages Git integration](https://developers.cloudflare.com/pages/get-started/git-integration/)
- [Cloudflare Pages Build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)
- [Cloudflare Pages Limits](https://developers.cloudflare.com/pages/platform/limits/)
- [Cloudflare Turnstile Widget Configuration](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/widget-configurations/)
- [Cloudflare Universal SSL](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/)
- [Netlify HTTPS](https://docs.netlify.com/domains-https/https-ssl/)
- [Vercel SSL Certificates](https://vercel.com/docs/domains/working-with-ssl)
- [GitHub Pages HTTPS](https://docs.github.com/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https)
