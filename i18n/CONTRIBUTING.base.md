# %{contributingTitle}

:::kiritan{locale=en}
Thanks for looking at this. This file covers the architecture, adding a new ecosystem, running the project locally, and releasing. For what the extension actually does, see [README.md](README.md).
:::

:::kiritan{locale=ja}
このプロジェクトに関心を持っていただき、ありがとうございます。このファイルでは、アーキテクチャ、新しいエコシステムの追加方法、ローカルでの実行方法、リリース手順を説明します。拡張機能でできることは [README.md](README.md) を参照してください。
:::

:::kiritan{locale=en}
## Language

Code comments and documentation (README, this file, etc.) are in English, so the project stays approachable to anyone reading the source.

Commit messages, issues and pull requests may be written in either English or Japanese, whichever you're more comfortable with — don't let the language be a reason not to contribute.

Whichever language you write the rest of the subject in, keep the [Conventional Commits](https://www.conventionalcommits.org/) type prefix (`feat:`, `fix:`, `docs:`, `chore:`, …) in English — `CHANGELOG.md` is generated straight from it (see Changelog below), and the generator only recognizes the English type names.
:::

:::kiritan{locale=ja}
## 言語について

コードのコメントとドキュメント(README、このファイルなど)は英語で書きます。ソースコードを読む人がだれでも理解できるようにするためです。

コミットメッセージ、Issue、プルリクエストは英語と日本語のどちらで書いても構いません。書きやすいほうを選んでください。言語を理由にコントリビュートをためらう必要はありません。

件名をどちらの言語で書く場合も、[Conventional Commits](https://www.conventionalcommits.org/) のタイプ(`feat:`、`fix:`、`docs:`、`chore:` など)は英語で書いてください。`CHANGELOG.md` はこのタイプをもとに生成され(後述の「変更履歴」を参照)、生成ツールは英語のタイプ名しか認識しないためです。
:::

:::kiritan{locale=en}
## Architecture

Everything hangs off one interface, [`LicenseProvider`](packages/core/src/providers/types.ts). A provider turns a manifest into a list of dependencies (`parse`) and resolves each one to a license (`resolve`). Providers are registered in [`packages/core/src/providers/index.ts`](packages/core/src/providers/index.ts). That registration is the only change the shared code needs when you add one.

The VS Code extension, the LSP server, and the [CLI](docs/cli.md) use the same providers from `packages/core`.

Everything a provider doesn't have to worry about is shared:

- [`packages/vscode-extension/src/annotator.ts`](packages/vscode-extension/src/annotator.ts) — debouncing, cancellation, concurrency limits, flicker-free redrawing, decoration and hover rendering
- [`packages/core/src/cache.ts`](packages/core/src/cache.ts) — the two-level (in-memory + on-disk) cache with a TTL
- [`packages/core/src/net.ts`](packages/core/src/net.ts) — fetch with a timeout and cancellation, and a small concurrency limiter

The npm provider ([`packages/core/src/providers/npm/`](packages/core/src/providers/npm/)) resolves in three steps — `node_modules`, then the lockfile, then the registry — each in its own file ([`installed.ts`](packages/core/src/providers/npm/installed.ts), [`lockfile/`](packages/core/src/providers/npm/lockfile/), [`registry.ts`](packages/core/src/providers/npm/registry.ts)). The JSR provider ([`packages/core/src/providers/jsr/`](packages/core/src/providers/jsr/)) reuses the npm registry client for `npm:` specifiers and routes `@jsr/scope__name` npm-compatibility names back to JSR.

For exactly how each ecosystem resolves a license (npm/JSR precedence, package-manager layouts, Cargo's lookup path), see [docs/resolution-details.md](docs/resolution-details.md).
:::

:::kiritan{locale=ja}
## アーキテクチャ

設計の中心は [`LicenseProvider`](packages/core/src/providers/types.ts) というインターフェース1つです。プロバイダーはマニフェストを依存関係のリストに変換し(`parse`)、それぞれのライセンスを調べます(`resolve`)。プロバイダーは [`packages/core/src/providers/index.ts`](packages/core/src/providers/index.ts) に登録します。新しいプロバイダーを追加するとき、共通部分のコードで必要な変更はこの登録だけです。

VS Code 拡張、LSP サーバー、[CLI](docs/cli.md) は、`packages/core` のプロバイダーを共通で使います。

プロバイダー自身が扱わなくてよい処理は、次の共通モジュールにまとめています。

- [`packages/vscode-extension/src/annotator.ts`](packages/vscode-extension/src/annotator.ts): デバウンス、キャンセル処理、同時実行数の制限、ちらつかない再描画、デコレーションとホバーの描画
- [`packages/core/src/cache.ts`](packages/core/src/cache.ts): TTL 付きの2段階(メモリとディスク)のキャッシュ
- [`packages/core/src/net.ts`](packages/core/src/net.ts): タイムアウトとキャンセルに対応した fetch と、同時実行数を制限する小さなリミッター

npm プロバイダー([`packages/core/src/providers/npm/`](packages/core/src/providers/npm/))は、`node_modules`、ロックファイル、レジストリの順に3段階で解決します。各段階は [`installed.ts`](packages/core/src/providers/npm/installed.ts)、[`lockfile/`](packages/core/src/providers/npm/lockfile/)、[`registry.ts`](packages/core/src/providers/npm/registry.ts) に分かれています。JSR プロバイダー([`packages/core/src/providers/jsr/`](packages/core/src/providers/jsr/))は、`npm:` 指定子には npm のレジストリクライアントをそのまま使い、npm 互換名の `@jsr/scope__name` は JSR に問い合わせます。

エコシステムごとの具体的な解決方法(npm と JSR の優先順位、パッケージマネージャーごとのディレクトリ構成、Cargo の探索順)は [docs/resolution-details.md](docs/resolution-details.md) を参照してください(英語のみ)。
:::

:::kiritan{locale=en}
### Cargo implementation

Cargo's implementation lives in [`packages/core/src/providers/crates/`](packages/core/src/providers/crates/). `parse.ts` uses the position-aware MIT-licensed `toml-eslint-parser` 1.0.3. It is ESM-only, so the shared `tsconfig.base.json` uses `"module": "Node20"`, under which TypeScript allows `require()` of an ES module, and every shipped entry point is an esbuild bundle that contains the parser. Its `engines` field (Node `^20.19.0`) concerns loading ESM, not runtime APIs, so the bundle still runs on the Node 20.9 of VS Code 1.90; check that again, and keep the extension's minimum VS Code version, when changing this dependency. TOML 1.0 declarations use their first line, or the dependency table header, as the annotation position. Invalid TOML yields no entries. Cargo requirements are interpreted independently of npm ranges; the saved Rust `semver::VersionReq` oracle and generated Cargo.lock fixture are described in [`cargo-provenance.md`](test/fixtures/lockfiles/cargo-provenance.md).

`workspace.ts` and `lockfile.ts` only locate declarations and uniquely matching public versions. `client.ts` shares a send-start limiter (one request per second) across clients and uses `fetchJson` for HTTP. Its `/versions` request deliberately omits `per_page`: the [API implementation](https://github.com/rust-lang/crates.io/blob/main/src/controllers/krate/versions.rs) returns all versions in this mode. A response advertising another page is rejected instead of being treated as complete. The version records carry `license`, so candidate selection needs no request for each individual version. They also carry `rust_version`, surfaced as the release's MSRV next to the license (normalized to a `>=` range); the metadata cache keys are versioned (`v2`) because v1 records predate that field. Exact locked versions use the per-version endpoint, including yanked versions. Transient failures are never written to `LicenseCache`; HTTP 429 delays subsequent sends for at least one minute without automatic retries.

Keep manifest resolution keys separate from public version metadata keys. The former include the URI, alias, section, source, requirement and workspace context; the latter share exact public metadata across documents. `invalidate()` clears auxiliary reads and cancels pending Cargo requests. No Cargo command, archive reader, source cache, filesystem watcher or dependency graph belongs here.
:::

:::kiritan{locale=ja}
### Cargoの実装

Cargoの実装は [`packages/core/src/providers/crates/`](packages/core/src/providers/crates/) にあります。`parse.ts` は位置情報を保持するMITライセンスの `toml-eslint-parser` 1.0.3 を使用しています。このパッケージは ESM 専用なので、共通の `tsconfig.base.json` は TypeScript が ES モジュールの `require()` を認める `"module": "Node20"` にしています。配布するエントリポイントはどれもパーサーを含めた esbuild のバンドルです。`engines` フィールドの指定(Node `^20.19.0`)は ESM の読み込みのためのもので、実行時の API には関係しません。そのため、バンドルは VS Code 1.90 の Node 20.9 でも動きます。この依存関係を変更する際はこの点を確認し直し、拡張機能がサポートする最小のVS Codeバージョンを維持してください。TOML 1.0の宣言は、その最初の行または依存関係テーブルのヘッダーを注釈の位置として使用します。不正なTOMLはエントリを生成しません。Cargoのバージョン要件はnpmの範囲指定とは独立して解釈されます。Rust の `semver::VersionReq` の結果を保存したテスト用の正解データ(オラクル)と、生成した Cargo.lock のフィクスチャについては [`cargo-provenance.md`](test/fixtures/lockfiles/cargo-provenance.md) で説明しています。

`workspace.ts` と `lockfile.ts` は宣言と一意に一致する公開バージョンを探すだけです。`client.ts` は送信開始のリミッター(1秒に1リクエスト)を全クライアント間で共有し、HTTP通信には `fetchJson` を使用します。`/versions` リクエストは意図的に `per_page` を省略しています。[APIの実装](https://github.com/rust-lang/crates.io/blob/main/src/controllers/krate/versions.rs)ではこのモードで全バージョンを返すためです。別ページの存在を示すレスポンスは、完了とみなさず拒否します。バージョンレコードには `license` が含まれるため、候補選定のために個々のバージョンへリクエストする必要はありません。レコードには `rust_version` も含まれ、リリースの MSRV としてライセンスの横に表示します (`>=` の範囲に正規化)。メタデータのキャッシュキーにはバージョン (`v2`) を付けています。v1 のレコードにはこのフィールドが無いためです。ロックされた正確なバージョンには、yank されたものも含めてバージョン別エンドポイントを使用します。一時的な失敗は `LicenseCache` に書き込まれません。HTTP 429の場合、自動リトライなしで以降の送信を少なくとも1分間遅延させます。

マニフェスト解決キーと公開バージョンのメタデータキーは分けて管理してください。前者はURI、エイリアス、セクション、ソース、要件、ワークスペースのコンテキストを含み、後者はドキュメント間で正確な公開メタデータを共有します。`invalidate()` は補助的な読み込みをクリアし、保留中のCargoリクエストをキャンセルします。Cargoコマンドの実行、アーカイブの読み込み、ソースキャッシュ、ファイルシステムウォッチャー、依存関係グラフのいずれもここには含まれません。
:::

:::kiritan{locale=en}
### MoonBit implementation

MoonBit's implementation lives in [`packages/core/src/providers/moonbit/`](packages/core/src/providers/moonbit/). moon is replacing `moon.mod.json` with `moon.mod`, a small DSL, so both are parsed: [`dsl.ts`](packages/core/src/providers/moonbit/dsl.ts) is a tokenizer for the [published grammar](https://docs.moonbitlang.com/en/latest/toolchain/moon/module.html) that reads only what is needed (the strings in a top-level `import` block, a `key = "string"`, a `key = [ … ]`) and skips whatever it does not recognize, so a half-typed statement never blanks out the dependencies above it. [`parse.ts`](packages/core/src/providers/moonbit/parse.ts) lowers both formats to the same entries, splitting each `import` item on its **last** `@` the way `read_module_from_dsl` does in moon.

A declared version is an exact `semver::Version`, never a range: moon resolves with [minimal version selection](https://github.com/moonbitlang/moon/blob/main/crates/mooncake/src/resolver/mvs.rs). Nothing here interprets ranges, and nothing runs `moon`. Resolution is [`.mooncakes`](packages/core/src/providers/moonbit/installed.ts) → `moon.work` members → the [registry index](packages/core/src/providers/moonbit/registryIndex.ts) → [mooncakes.io](packages/core/src/providers/moonbit/client.ts); the first two answer from the manifest that `moon build` unpacked, which is the only source that knows where selection actually landed, and both are checked before a declared version is even looked at — a `moon.work` member's `@version` is ignored by moon whatever it says, so validating it first would misreport a member with an odd placeholder version as unresolvable instead of skipped.

The registry index is the clone `moon update` maintains in `$MOON_HOME/registry/index` (`~/.moon` by default), one JSON-lines file per module carrying every version **and its license** — which is why an installed toolchain resolves offline. Keep dropping a malformed line on its own rather than the whole file, as the crates.io client does for a bad version record.

mooncakes.io answers `/api/v0/modules/<user>/<module>@<version>` with that release's metadata and `…/<user>/<module>` with the newest one; only the exact-version answer is cached, since the newest release is by definition what changes. That route has **no form for a nested name** such as `moonbitlang/lex/runtime`, even though the index carries one — those resolve from disk only and must not be given a hover link that would fail to load. The registry publishes no rate limit, so sends are spaced out instead of filling `maxConcurrentRequests`, and an HTTP 429 stands down for a minute without retrying.

No `moon` invocation, archive download, `.mbt` parsing, package-level (`moon.pkg`) handling or dependency graph belongs here.
:::

:::kiritan{locale=ja}
### MoonBitの実装

MoonBitの実装は [`packages/core/src/providers/moonbit/`](packages/core/src/providers/moonbit/) にあります。moonは `moon.mod.json` を小さなDSLである `moon.mod` に置き換えている途中のため、両方をパースします。[`dsl.ts`](packages/core/src/providers/moonbit/dsl.ts) は[公開されている文法](https://docs.moonbitlang.com/en/latest/toolchain/moon/module.html)に対するトークナイザーで、必要な部分(トップレベルの `import` ブロック内の文字列、`key = "string"`、`key = [ … ]`)だけを読み取り、認識できないものはすべてスキップします。そのため、途中まで書きかけの文があっても、その上に書かれた依存関係が消えることはありません。[`parse.ts`](packages/core/src/providers/moonbit/parse.ts) は両方の形式を同じエントリ形式に変換し、各 `import` の項目をmoonの `read_module_from_dsl` と同じように**最後の** `@` で分割します。

宣言されたバージョンは正確な `semver::Version` であり、範囲指定ではありません。moonは[minimal version selection](https://github.com/moonbitlang/moon/blob/main/crates/mooncake/src/resolver/mvs.rs)で解決するためです。ここでは範囲を解釈する処理は一切なく、`moon` コマンドも実行しません。解決順序は [`.mooncakes`](packages/core/src/providers/moonbit/installed.ts) → `moon.work` メンバー → [レジストリインデックス](packages/core/src/providers/moonbit/registryIndex.ts) → [mooncakes.io](packages/core/src/providers/moonbit/client.ts) で、最初の2つは `moon build` が展開したマニフェストを読みます。minimal version selection が実際に選んだバージョンが分かるのは、この展開済みのマニフェストだけです。また、この2つは宣言されたバージョンを検証する**前に**確認します。moon は `moon.work` メンバーの `@version` を内容に関係なく無視するので、先にバージョンを検証すると、仮のバージョンを書いたメンバーを「スキップ」ではなく「解決できない」と誤って報告してしまいます。

レジストリインデックスは、`moon update` が `$MOON_HOME/registry/index`(デフォルトは `~/.moon`)に維持しているクローンで、モジュールごとに1つのJSON Lines形式のファイルに、すべてのバージョン**とそのライセンス**が記録されています。そのため、ツールチェーンをインストールしていればオフラインで解決できます。壊れた行があってもファイル全体は捨てず、その行だけを読み飛ばす動作を保ってください。crates.io クライアントも不正なバージョンレコードを同じように扱います。

mooncakes.io は `/api/v0/modules/<user>/<module>@<version>` でそのリリースのメタデータを、`…/<user>/<module>` で最新版のメタデータを返します。最新版はあとから変わるので、バージョンを指定した応答だけをキャッシュします。インデックスには `moonbitlang/lex/runtime` のようなネストした名前も載っていますが、この API にはネストした名前を指定する**形式がありません**。そのため、そうしたモジュールはディスクからだけ解決し、開けないホバーリンクを付けてはいけません。レジストリはレート制限を公表していないので、`maxConcurrentRequests` の上限まで同時に送らず、間隔を空けて送ります。HTTP 429 が返ったら、リトライせずに1分間送信を止めます。

`moon` コマンドの実行、アーカイブのダウンロード、`.mbt` のパース、パッケージレベル(`moon.pkg`)の扱い、依存関係グラフのいずれもここには含まれません。
:::

:::kiritan{locale=en}
### Go implementation

Go's implementation lives in [`packages/core/src/providers/go/`](packages/core/src/providers/go/). [`parse.ts`](packages/core/src/providers/go/parse.ts) follows the lexical rules of `golang.org/x/mod/modfile` — one directive per line, `//` comments, `verb ( … )` blocks, quoted or raw strings — and reads only `require` and `replace`. `replace` is applied at parse time, an exact-version replacement winning over a wildcard one the way the go command picks; a directory target makes the requirement skipped, and a module target makes it resolve as that module.

A required version is exact: the go command uses minimal version selection, and since Go 1.17 the main module's `go.mod` lists every module the build needs at its selected version. Nothing interprets ranges, and nothing runs `go`.

Licenses come from [deps.dev](https://docs.deps.dev/api/v3/) (`GetVersion`), via [`client.ts`](packages/core/src/providers/go/client.ts): the module mirror serves no license metadata and pkg.go.dev has no API for it. Several entries in its `licenses` mean several license files in the module, so they are joined with `AND`; `non-standard` is dropped. Only found answers are cached — deps.dev may not have ingested a fresh release yet. The hover links to `https://pkg.go.dev/<module>@<version>` only after deps.dev has answered for that version, which is what shows the module is public.

[`env.ts`](packages/core/src/providers/go/env.ts) reads `GOPRIVATE`, `GONOPROXY` and `GONOSUMDB` from the process environment, then from the go env file (`$GOENV`, or `go/env` under `os.UserConfigDir()`), and matches them like `module.MatchPrefixPatterns`. A matching module is skipped before any request, so a private module's path never leaves the machine. Keep that check ahead of every network call. The one item deps.dev does not carry, a version's `go` directive, is read from that version's own `go.mod` on the module proxy; it is decoration only, and a failed read never changes the license result.

No `go` invocation, module cache or license-file reading, `go.sum`/`go.work` handling or dependency graph belongs here.
:::

:::kiritan{locale=ja}
### Goの実装

Goの実装は [`packages/core/src/providers/go/`](packages/core/src/providers/go/) にあります。[`parse.ts`](packages/core/src/providers/go/parse.ts) は `golang.org/x/mod/modfile` の字句規則(1行に1ディレクティブ、`//` コメント、`verb ( … )` ブロック、ダブルクォートとバッククォートの文字列)に従い、`require` と `replace` だけを読みます。`replace` はパースの時点で適用します。goコマンドと同じく、バージョン指定の置き換えがワイルドカードの置き換えより優先されます。置き換え先がディレクトリならその `require` の項目はスキップし、モジュールなら置き換え先のモジュールとして解決します。

`require` に書かれるバージョンは、範囲ではなく1つの正確なバージョンです。goコマンドはminimal version selectionを使い、Go 1.17以降はメインモジュールの `go.mod` に、ビルドに必要なすべてのモジュールが選ばれたバージョンで書かれるためです。範囲を解釈する処理はなく、`go` コマンドも実行しません。

ライセンスは [`client.ts`](packages/core/src/providers/go/client.ts) から [deps.dev](https://docs.deps.dev/api/v3/) の `GetVersion` に問い合わせて取得します。モジュールミラーはライセンスのメタデータを配信しておらず、pkg.go.devにもそのためのAPIがないためです。`licenses` に複数のエントリがあるのはモジュール内にライセンスファイルが複数あるということなので、`AND` でつなぎます。`non-standard` は除外します。キャッシュするのはライセンスが見つかった応答だけです。公開直後のリリースは、まだdeps.devに取り込まれていないことがあります。ホバーから `https://pkg.go.dev/<module>@<version>` にリンクするのは、deps.dev がそのバージョンについて応答したあとだけです。deps.dev が応答したことで、そのモジュールが公開されていると判断できるためです。

[`env.ts`](packages/core/src/providers/go/env.ts) は `GOPRIVATE`、`GONOPROXY`、`GONOSUMDB` をプロセスの環境変数から、次にgoのenvファイル(`$GOENV`、または `os.UserConfigDir()` 配下の `go/env`)から読み、`module.MatchPrefixPatterns` と同じ方法で照合します。一致したモジュールはリクエストの前にスキップするので、プライベートモジュールのパスがマシンの外に出ることはありません。このチェックは必ずすべてのネットワーク呼び出しより前に置いてください。deps.dev が持っていない唯一の項目である各バージョンの `go` ディレクティブは、モジュールプロキシ上のそのバージョン自身の `go.mod` から読みます。ライセンスの横に添える補足情報なので、読み取りに失敗してもライセンスの結果は変わりません。

`go` コマンドの実行、モジュールキャッシュやライセンスファイルの読み込み、`go.sum`/`go.work` の扱い、依存関係グラフのいずれもここには含まれません。
:::

:::kiritan{locale=en}
### Ruby implementation

Ruby's implementation lives in [`packages/core/src/providers/rubygems/`](packages/core/src/providers/rubygems/). [`parse.ts`](packages/core/src/providers/rubygems/parse.ts) tokenizes just enough Ruby for the two manifest forms — a Gemfile's `gem` calls and a gemspec's `add_dependency` family — and never executes anything. `git:`/`github:`/`path:` options and gems declared under a non-default `source` are skipped at parse time, so their names are never sent to rubygems.org. Version requirements are interpreted the way `Gem::Requirement` does, in [`spec.ts`](packages/core/src/providers/rubygems/spec.ts), independently of npm and Cargo ranges.

[`lockfile.ts`](packages/core/src/providers/rubygems/lockfile.ts) only locates declarations and uniquely matching public versions: just the `GEM` sections of Gemfile.lock whose remotes are public sources are indexed. [`client.ts`](packages/core/src/providers/rubygems/client.ts) reads `GET /api/v1/versions/<name>.json`, which carries every published version and its licenses in one response — the same shape as the crates.io client — so candidate selection needs no request per version. Platform builds of one release collapse to a single record. A gemspec's `licenses` list names every license the release is distributed under, so several entries are joined with `AND`. The same response carries each release's `ruby_version` (its `required_ruby_version`), shown next to the license the way npm shows `engines.node`; an unconstrained release reports `>= 0` and shows nothing.

No `ruby` or `bundle` invocation, installed-gem reading or dependency graph belongs here.
:::

:::kiritan{locale=ja}
### Rubyの実装

Rubyの実装は [`packages/core/src/providers/rubygems/`](packages/core/src/providers/rubygems/) にあります。[`parse.ts`](packages/core/src/providers/rubygems/parse.ts) は、Gemfile の `gem` 呼び出しと gemspec の `add_dependency` 系という2つの形式を読むのに必要な分だけ Ruby をトークン化し、コードは実行しません。`git:`/`github:`/`path:` オプションと、デフォルトでない `source` の下で宣言された gem はパースの時点でスキップするので、それらの名前が rubygems.org に送られることはありません。バージョン要件は [`spec.ts`](packages/core/src/providers/rubygems/spec.ts) で `Gem::Requirement` と同じ方法で解釈し、npm や Cargo の範囲とは独立しています。

[`lockfile.ts`](packages/core/src/providers/rubygems/lockfile.ts) は宣言の特定と、一意に一致する公開バージョンの選択だけを行います。インデックス化するのは、remote が公開ソースである Gemfile.lock の `GEM` セクションだけです。[`client.ts`](packages/core/src/providers/rubygems/client.ts) は `GET /api/v1/versions/<name>.json` を読みます。このレスポンスは公開済みの全バージョンとそのライセンスを1回で返すので (crates.io クライアントと同じ形です)、候補の選択にバージョンごとのリクエストは不要です。1つのリリースのプラットフォーム別ビルドは1レコードにまとめます。gemspec の `licenses` リストはそのリリースが配布されるすべてのライセンスを列挙したものなので、複数エントリは `AND` でつなぎます。

同じレスポンスには各リリースの `ruby_version` (`required_ruby_version`) も含まれ、npm の `engines.node` と同じ形でライセンスの横に表示します。制約なしは `>= 0` と報告されるので、その場合は何も表示しません。

`ruby` や `bundle` の実行、インストール済み gem の読み込み、依存関係グラフのいずれもここには含まれません。
:::

:::kiritan{locale=en}
### Composer implementation

Composer's implementation lives in [`packages/core/src/providers/composer/`](packages/core/src/providers/composer/). [`parse.ts`](packages/core/src/providers/composer/parse.ts) reads `require` and `require-dev` from the jsonc-parser AST, lowercases names (`composer.lock`, `installed.json` and Packagist all key packages that way) and drops platform packages (`php`, `ext-*`, `lib-*`, `composer-*-api`), which constrain PHP itself rather than a package with a license. It also picks up `config.vendor-dir`, `minimum-stability`, `prefer-stable` and whether `repositories` disables Packagist.

Resolution runs vendor → lock → registry, like npm. [`installed.ts`](packages/core/src/providers/composer/installed.ts) reads `<vendor-dir>/composer/installed.json` (the Composer 2 object or the Composer 1 array; no parent-directory walk, since Composer never hoists), [`lockfile.ts`](packages/core/src/providers/composer/lockfile.ts) reads `composer.lock`, and [`client.ts`](packages/core/src/providers/composer/client.ts) asks Packagist's p2 endpoint. Both files on disk carry each package's `license`, so a hit there is an answer, not just a pinned version. [`metadata.ts`](packages/core/src/providers/composer/metadata.ts) decodes all three sources into one `PackageRecord` and owns the rules they share: a `license` array is disjunctive by Composer's definition, so it is joined with `OR` — the opposite of deps.dev's `AND` for Go; a record's `require.php` becomes `phpVersion`; and the hover title links to Packagist only when the record's `notification-url` is Packagist's (or it came from p2), so a `path`/`vcs` package never gets a link that 404s.

A vendored or locked version is reported only if it still satisfies the manifest's constraint, so a stale lock falls through to Packagist instead of lying. A `dev-*` branch satisfies through its aliases — the constraint's own `as` clause, the record's `extra.branch-alias`, or the lock's `aliases` — which is how Composer itself lets `^1.0` be met by `dev-main`. Branches never resolve from Packagist.

[`spec.ts`](packages/core/src/providers/composer/spec.ts) is a port of `composer/semver` (`VersionParser::normalize`, `parseConstraints`, `parseStability` and PHP's `version_compare`), independent of npm and Cargo ranges, tested against TSV oracles the real library generated; [`composer-provenance.md`](test/fixtures/lockfiles/composer-provenance.md) says how to regenerate them, and the oracle wins over any prose description. Candidate selection without a lock follows Composer's stability rules: an explicit `@flag` replaces `minimum-stability` for that package, a prerelease named in the constraint lowers it, and `prefer-stable` prefers a stable candidate over a higher unstable one. p2 responses are minified — each version lists only the keys that changed, and `"__unset"` removes one — and are expanded before anything reads them; the expanded list is cached, a miss is not. Requests go out in parallel under `maxConcurrentRequests`, since p2 files are static CDN JSON, but an HTTP 429 pauses every client for a minute without retrying.

No `composer` invocation, private repository (Private Packagist, Satis, `vcs`/`path` repositories), `COMPOSER_VENDOR_DIR` handling, `replace`/`provide` resolution or dependency graph belongs here.
:::

:::kiritan{locale=ja}
### Composerの実装

Composerの実装は [`packages/core/src/providers/composer/`](packages/core/src/providers/composer/) にあります。[`parse.ts`](packages/core/src/providers/composer/parse.ts) は jsonc-parser の AST から `require` と `require-dev` を読み、名前を小文字にそろえ(`composer.lock`、`installed.json`、Packagist はいずれも小文字でパッケージを管理しています)、プラットフォームパッケージ(`php`、`ext-*`、`lib-*`、`composer-*-api`)は捨てます。これらはライセンスを持つパッケージではなく、PHP 自体への制約だからです。あわせて `config.vendor-dir`、`minimum-stability`、`prefer-stable`、`repositories` が Packagist を無効化しているかどうかも読み取ります。

解決は npm と同じく vendor → lock → レジストリの順に進みます。[`installed.ts`](packages/core/src/providers/composer/installed.ts) は `<vendor-dir>/composer/installed.json`(Composer 2 のオブジェクト形式と Composer 1 の配列形式の両方)を読みます。Composer はホイスティングをしないので、親ディレクトリは探索しません。[`lockfile.ts`](packages/core/src/providers/composer/lockfile.ts) は `composer.lock` を読み、[`client.ts`](packages/core/src/providers/composer/client.ts) は Packagist の p2 エンドポイントに問い合わせます。ディスク上の2つのファイルはどちらも各パッケージの `license` を持っているので、そこで見つかればライセンスまで分かります。[`metadata.ts`](packages/core/src/providers/composer/metadata.ts) は3つの情報源を1つの `PackageRecord` に変換し、3つに共通する規則もここにまとめています。`license` 配列は Composer の定義では「いずれかを選べる」という意味なので、`OR` でつなぎます。Go で deps.dev の結果を `AND` でつなぐのとは逆です。レコードの `require.php` は `phpVersion` になります。ホバータイトルの Packagist へのリンクは、レコードの `notification-url` が Packagist のもの(または p2 由来)であるときだけ付けるので、`path`/`vcs` 由来のパッケージに 404 になるリンクは付きません。

vendor や lock のバージョンは、マニフェストの制約を今も満たしている場合にだけ報告します。そのため、古くなった lock は誤ったバージョンを報告せず、Packagist での解決に進みます。`dev-*` ブランチは、制約自身の `as` 句、レコードの `extra.branch-alias`、lock の `aliases` というエイリアスを通じて制約を満たせます。これは Composer 自身が `^1.0` を `dev-main` で満たせるようにしている仕組みと同じです。ブランチが Packagist から解決されることはありません。

[`spec.ts`](packages/core/src/providers/composer/spec.ts) は `composer/semver`(`VersionParser::normalize`、`parseConstraints`、`parseStability`、PHP の `version_compare`)の移植で、npm や Cargo の範囲指定とは独立しています。実際のライブラリが生成した TSV のオラクルに対してテストされており、再生成の方法は [`composer-provenance.md`](test/fixtures/lockfiles/composer-provenance.md) に書いてあります。説明文とオラクルが食い違うときは、オラクルの結果に合わせてください。lock がない場合の候補選定は Composer の安定度ルールに従います。明示的な `@flag` はそのパッケージについて `minimum-stability` を置き換え、制約に書かれたプレリリースは下限を下げ、`prefer-stable` はより高い不安定版よりも安定版を優先します。p2 のレスポンスは minified 形式(各バージョンは前のバージョンから変わったキーだけを持ち、`"__unset"` はキーの削除を表す)なので、読む前に展開します。展開済みのリストはキャッシュしますが、見つからなかった結果はキャッシュしません。p2 は静的な CDN 配信の JSON なので、リクエストは `maxConcurrentRequests` の範囲で並列に送りますが、HTTP 429 が返った場合はすべてのクライアントが1分間送信を止め、リトライはしません。

`composer` コマンドの実行、プライベートリポジトリ(Private Packagist、Satis、`vcs`/`path` リポジトリ)、`COMPOSER_VENDOR_DIR` の扱い、`replace`/`provide` の解決、依存関係グラフのいずれもここには含まれません。
:::

:::kiritan{locale=en}
### Python implementation

Python's implementation lives in [`packages/core/src/providers/pypi/`](packages/core/src/providers/pypi/). One provider (id `pypi`) reads three kinds of manifest: [`pyproject.ts`](packages/core/src/providers/pypi/pyproject.ts) reads `pyproject.toml` — PEP 621 `[project]` dependencies and optional dependencies, PEP 735 `[dependency-groups]`, `[build-system] requires`, uv's and PDM's dev dependencies, and Poetry's `[tool.poetry]` tables, whose `^`/`~` constraints [`poetry.ts`](packages/core/src/providers/pypi/poetry.ts) translates into PEP 440 the way poetry-core does; [`requirements.ts`](packages/core/src/providers/pypi/requirements.ts) reads `requirements*.txt`/`*.in` and files under a `requirements/` directory; and [`pipfile.ts`](packages/core/src/providers/pypi/pipfile.ts) reads Pipenv's `Pipfile`. Every string requirement goes through the PEP 508 parser in [`requirement.ts`](packages/core/src/providers/pypi/requirement.ts), which drops extras and environment markers, and names are compared in their PEP 503 normalized form, as PyPI, lockfiles and installed metadata all key them. A requirement that comes from a URL, path or VCS checkout (`name @ url`, a uv source, Poetry's `git`/`path`/`url`, a Pipfile's `git`/`path`/`file`) is direct: only an installed copy can answer for it.

Resolution runs `.venv` → lockfile → PyPI. [`installed.ts`](packages/core/src/providers/pypi/installed.ts) finds the nearest `.venv` or `venv` holding a `pyvenv.cfg`, in the manifest's directory or above it, lists `*.dist-info` directories in its `Lib/site-packages` (Windows) or `lib/python*/site-packages` (POSIX), and reads `METADATA`; this needs `FileSystemLike.readDirectory`, the only provider that lists a directory. [`lockfile.ts`](packages/core/src/providers/pypi/lockfile.ts) reads `uv.lock` (searched upward to the uv workspace root), `poetry.lock`, `pdm.lock` and `pylock.toml` for a `pyproject.toml`, and `Pipfile.lock` for a `Pipfile`; `requirements*.txt` has no lockfile of its own. An installed or locked version counts only while it satisfies the manifest's constraint, and a lockfile must pin exactly one satisfying version, or the entry falls through. Lockfiles hold no license, so a locked version still costs one PyPI request. Without a lock, [`client.ts`](packages/core/src/providers/pypi/client.ts) asks `https://pypi.org/pypi/<name>/<version>/json` directly for a lone `==` pin — PEP 592 lets a pin select a yanked release — and otherwise reads `https://pypi.org/pypi/<name>/json`, skips releases with no files and yanked ones, and picks the highest match under PEP 440's prerelease rules. That response's `info` describes the latest release and is cached as its metadata, so a range the latest release satisfies costs one request.

A custom index decides what may be sent to PyPI. When `pyproject.toml` configures one that is not `explicit` (uv's `[[tool.uv.index]]` or `index-url`, a Poetry source without `priority = "explicit"`, a PDM source), or a `requirements*.txt` sets `--index-url`/`--extra-index-url` elsewhere, or a Pipfile package's source is not PyPI, the entry is not `pypiOnly` and its name is never sent to PyPI unless a lockfile records PyPI as where that package came from. uv.lock, poetry.lock, Pipfile.lock and pylock.toml entries with `index` record a source; pdm.lock does not, so a pin from it is never evidence. The hover title links to `https://pypi.org/project/<name>/<version>/` only for a `pypiOnly` entry that was not installed from a URL or path (PEP 610 `direct_url.json`).

[`metadata.ts`](packages/core/src/providers/pypi/metadata.ts) decodes both a `METADATA` file and PyPI's `info` into one `PackageMetadata`. The license is the first of: PEP 639 `License-Expression`; license classifiers when every one maps to an SPDX identifier (the table comes from trove-classifiers, joined with `OR` because a project tags every license it may be used under); the free-text `License` field when it is a short single line; and finally the classifiers by name, so an ambiguous one such as `BSD License` is shown as written instead of guessed. `Requires-Python` becomes `pythonVersion`, shown like npm's `engines.node`.

[`spec.ts`](packages/core/src/providers/pypi/spec.ts) implements PEP 440 parsing, ordering, specifiers and candidate selection, independent of every other ecosystem's ranges, and is tested against TSV oracles that `packaging` generated; [`pypi-provenance.md`](test/fixtures/lockfiles/pypi-provenance.md) says how to regenerate them and the lock fixtures, and the oracle wins over any prose description. Nothing here runs Python, pip, uv or any other tool, reads environments outside the project (Poetry's and Pipenv's cache directories, conda, `$VIRTUAL_ENV`), or follows `-r`/`-c` includes in requirements files.
:::

:::kiritan{locale=ja}
### Pythonの実装

Pythonの実装は [`packages/core/src/providers/pypi/`](packages/core/src/providers/pypi/) にあります。1つのプロバイダー(id は `pypi`)が3種類のマニフェストを読みます。[`pyproject.ts`](packages/core/src/providers/pypi/pyproject.ts) は `pyproject.toml` を読みます。対象は PEP 621 の `[project]` の依存関係と optional dependencies、PEP 735 の `[dependency-groups]`、`[build-system]` の `requires`、uv と PDM の dev dependencies、Poetry の `[tool.poetry]` のテーブルです。Poetry の `^` と `~` の制約は、[`poetry.ts`](packages/core/src/providers/pypi/poetry.ts) が poetry-core と同じ規則で PEP 440 に変換します。[`requirements.ts`](packages/core/src/providers/pypi/requirements.ts) は `requirements*.txt` と `*.in`、`requirements/` ディレクトリ内のファイルを読み、[`pipfile.ts`](packages/core/src/providers/pypi/pipfile.ts) は Pipenv の `Pipfile` を読みます。文字列で書かれた依存関係はすべて [`requirement.ts`](packages/core/src/providers/pypi/requirement.ts) の PEP 508 パーサーを通り、extras と環境マーカーは捨てます。PyPI、lockfile、インストール済みのメタデータはどれも PEP 503 で正規化した名前でパッケージを管理しているので、名前はこの形で比較します。URL、パス、VCS から取得する依存関係(`name @ url`、uv の sources、Poetry の `git`/`path`/`url`、Pipfile の `git`/`path`/`file`)は direct として扱い、インストール済みのものからしかライセンスを取りません。

解決は `.venv` → lockfile → PyPI の順に進みます。[`installed.ts`](packages/core/src/providers/pypi/installed.ts) はマニフェストのディレクトリかその上にある、`pyvenv.cfg` を持つ一番近い `.venv` か `venv` を探します。見つかったら `Lib/site-packages`(Windows)か `lib/python*/site-packages`(POSIX)の `*.dist-info` ディレクトリを列挙し、`METADATA` を読みます。ディレクトリを列挙するプロバイダーはこれだけで、そのために `FileSystemLike.readDirectory` があります。[`lockfile.ts`](packages/core/src/providers/pypi/lockfile.ts) は、`pyproject.toml` に対しては `uv.lock`(uv ワークスペースのルートまで上にたどって探す)、`poetry.lock`、`pdm.lock`、`pylock.toml` を、`Pipfile` に対しては `Pipfile.lock` を読みます。`requirements*.txt` には対応する lockfile がありません。インストール済みや lockfile のバージョンは、マニフェストの制約を満たしている場合にだけ使います。lockfile の場合は、制約を満たすバージョンがちょうど1つに決まる必要があり、そうでなければ次の段階に進みます。lockfile にはライセンスが書かれていないので、lockfile で決まったバージョンでも PyPI へのリクエストが1回必要です。lockfile がない場合、[`client.ts`](packages/core/src/providers/pypi/client.ts) は `==` のピン1つだけなら `https://pypi.org/pypi/<name>/<version>/json` を直接取得します。PEP 592 により、ピンは yanked のリリースも選べます。それ以外は `https://pypi.org/pypi/<name>/json` を読み、ファイルのないリリースと yanked のリリースを除いて、PEP 440 のプレリリースの規則に従って一番高いものを選びます。このレスポンスの `info` は最新リリースの情報なので、そのメタデータとしてキャッシュします。最新リリースが範囲を満たすなら、リクエストは1回で済みます。

PyPI に何を送ってよいかは、カスタムインデックスの設定で決まります。`pyproject.toml` に `explicit` でないインデックス(uv の `[[tool.uv.index]]` や `index-url`、`priority = "explicit"` のない Poetry のソース、PDM のソース)がある場合、`requirements*.txt` が PyPI 以外を指す `--index-url` か `--extra-index-url` を設定している場合、Pipfile のパッケージのソースが PyPI でない場合、そのエントリは `pypiOnly` になりません。このとき、lockfile がそのパッケージの取得元を PyPI と記録していない限り、名前を PyPI に送りません。取得元を記録しているのは uv.lock、poetry.lock、Pipfile.lock と、`index` を持つ pylock.toml のエントリです。pdm.lock は取得元を記録しないので、pdm.lock のピンは根拠になりません。ホバータイトルの `https://pypi.org/project/<name>/<version>/` へのリンクは、`pypiOnly` で、URL やパスからインストールされていない(PEP 610 の `direct_url.json` がない)エントリにだけ付けます。

[`metadata.ts`](packages/core/src/providers/pypi/metadata.ts) は `METADATA` ファイルと PyPI の `info` のどちらも1つの `PackageMetadata` に変換します。ライセンスは次の順で最初に見つかったものを使います。PEP 639 の `License-Expression`、すべてが SPDX 識別子に対応するときのライセンス分類子(対応表は trove-classifiers から作り、複数あれば `OR` でつなぐ。プロジェクトは利用できるライセンスをすべて分類子に並べるため)、短い1行の `License` フィールド、最後に分類子の名前です。最後の段階があるので、`BSD License` のようにどのライセンスか決まらない分類子も推測せずにそのまま表示します。`Requires-Python` は `pythonVersion` になり、npm の `engines.node` と同じ形で表示します。

[`spec.ts`](packages/core/src/providers/pypi/spec.ts) は PEP 440 のバージョンの解析、順序、specifier、候補の選定を実装しており、ほかのエコシステムの範囲指定とは独立しています。`packaging` が生成した TSV のオラクルに対してテストされており、オラクルと lockfile のフィクスチャの再生成方法は [`pypi-provenance.md`](test/fixtures/lockfiles/pypi-provenance.md) に書いてあります。説明文とオラクルが食い違うときは、オラクルの結果に合わせてください。Python、pip、uv などのツールの実行、プロジェクト外の環境(Poetry や Pipenv のキャッシュディレクトリ、conda、`$VIRTUAL_ENV`)の読み込み、requirements ファイルの `-r`/`-c` によるインクルードのいずれもここには含まれません。
:::

:::kiritan{locale=en}
### Emela implementation

Emela's implementation lives in [`packages/core/src/providers/emela/`](packages/core/src/providers/emela/). [`parse.ts`](packages/core/src/providers/emela/parse.ts) reads `[dependencies]` and `[dev-dependencies]` of `Pome.toml` with the shared TOML reader, and leaves a Pome named in `[replace]` unresolved. [`local.ts`](packages/core/src/providers/emela/local.ts) reads `Pome.lock` beside the manifest for the version minimal version selection settled on, and the Pome cache (`$EMELA_POME_CACHE`, `~/.emela/pomes`) for that version's verified `Pome.toml`. [`client.ts`](packages/core/src/providers/emela/client.ts) reads the same file from the Pome proxy, trying `EMELA_POMEPROXY` in order past 404 and 410.

The license is `[pome].license`, the author's own declaration. [`spec.ts`](packages/core/src/providers/emela/spec.ts) checks it for SPDX expression syntax the same way `emela-pome` does (`crates/emela-pome/src/license.rs` in the compiler), and an invalid value counts as declaring none. `[pome].emela` becomes `emelaVersion`, shown like npm's `engines.node`. A Pome matching `EMELA_POMEPRIVATE` is never sent to a proxy; keep that check ahead of every network call.

Nothing here runs `emela` or git, follows `direct`, or verifies hashes against the sumdb.
:::

:::kiritan{locale=ja}
### Emelaの実装

Emelaの実装は [`packages/core/src/providers/emela/`](packages/core/src/providers/emela/) にあります。[`parse.ts`](packages/core/src/providers/emela/parse.ts) は共通の TOML リーダーで `Pome.toml` の `[dependencies]` と `[dev-dependencies]` を読み、`[replace]` にある Pome は解決しません。[`local.ts`](packages/core/src/providers/emela/local.ts) は、マニフェストの隣の `Pome.lock` から minimal version selection で決まったバージョンを読み、Pome キャッシュ(`$EMELA_POME_CACHE`、既定は `~/.emela/pomes`)からそのバージョンの検証済み `Pome.toml` を読みます。[`client.ts`](packages/core/src/providers/emela/client.ts) は同じファイルを Pome プロキシから読みます。`EMELA_POMEPROXY` を順に試し、404 と 410 のときだけ次へ進みます。

ライセンスは作者自身が宣言する `[pome].license` です。[`spec.ts`](packages/core/src/providers/emela/spec.ts) は `emela-pome`(コンパイラの `crates/emela-pome/src/license.rs`)と同じ規則で SPDX 式の構文だけを確かめ、構文に合わない値はライセンスの宣言なしとして扱います。`[pome].emela` は `emelaVersion` になり、npm の `engines.node` と同じ形で表示します。`EMELA_POMEPRIVATE` に一致する Pome はプロキシに送りません。この確認はどのネットワークアクセスよりも前に置いてください。

`emela` や git の実行、`direct` の取得、sumdb とのハッシュ照合はここには含まれません。
:::

:::kiritan{locale=en}
## Adding another ecosystem

Implement `LicenseProvider`, register it, and add its activation events and settings.

```ts
export class ExampleLicenseProvider implements LicenseProvider {
  readonly id = "example";
  supports(document) { /* recognize the manifest */ }
  isEnabled() { return getSetting("example.enabled", true); }
  parse(document) { /* → DependencyEntry[] (name, spec, section, line) */ }
  cacheKey(entry) { /* include document/source context when resolution depends on it */ }
  async resolve(entry, document, token) { /* → LicenseInfo */ }
}
```

Register it in [`packages/core/src/providers/index.ts`](packages/core/src/providers/index.ts) and add the language to `activationEvents` in [`packages/vscode-extension/package.json`](packages/vscode-extension/package.json).

Also add a row to [`i18n/supported-languages.json`](i18n/supported-languages.json), which supplies the language/package-manager table in both READMEs, and remove the corresponding "planned" row if there's a tracking issue for it. Store shared cells once and use `{ "en": "…", "ja": "…" }` only for cells that differ by locale.
:::

:::kiritan{locale=ja}
## 別のエコシステムを追加する

`LicenseProvider` を実装して登録し、拡張機能の起動条件と設定を追加します。

```ts
export class ExampleLicenseProvider implements LicenseProvider {
  readonly id = "example";
  supports(document) { /* マニフェストを認識する */ }
  isEnabled() { return getSetting("example.enabled", true); }
  parse(document) { /* → DependencyEntry[] (name, spec, section, line) */ }
  cacheKey(entry) { /* 解決結果がドキュメント/ソースのコンテキストに依存する場合は含める */ }
  async resolve(entry, document, token) { /* → LicenseInfo */ }
}
```

[`packages/core/src/providers/index.ts`](packages/core/src/providers/index.ts) に登録し、[`packages/vscode-extension/package.json`](packages/vscode-extension/package.json) の `activationEvents` に対象の言語を追加してください。

README の英語版と日本語版にある対応言語の表は、[`i18n/supported-languages.json`](i18n/supported-languages.json) から生成しています。ここにも行を追加してください。その言語の Issue があって「対応予定」の行がある場合は、その行を削除してください。共通のセルは一度だけ書き、言語によって異なるセルだけ `{ "en": "…", "ja": "…" }` で指定します。
:::

:::kiritan{locale=en}
### Link the hover title to the package's registry page

Every provider is expected to make the hover title clickable, the same way npm and JSR do — don't ship one that leaves it as plain text. Set one of these two `LicenseInfo` fields from `resolve()`, whichever fits the registry's URL shape:

- `registryPackageName` — when the target really is `https://www.npmjs.com/package/<name>/v/<version>` (npm and npm-compatible aliases only; nothing else should set this).
- `packagePageUrl` — the exact URL for anything else, e.g. `https://crates.io/crates/<name>/<version>` or `https://pypi.org/project/<name>/<version>/`. This is what JSR uses.

`buildHover` in [`packages/core/src/format.ts`](packages/core/src/format.ts) picks whichever is set (`registryPackageName` wins if somehow both are) and wraps it around the `` `name@version` `` title automatically — do not build that link yourself. Two things matter when you set it:

- **Resolve aliases first.** The link must point at the actual registry package, not the local manifest key — see how the npm provider follows an `npm:` alias to its real target before setting `registryPackageName` (`packages/core/src/providers/npm/index.ts`).
- **Never link something that isn't really on that registry.** A `file:`/`git`/local-path dependency, or one you're not confident about, should leave both fields unset rather than link to a URL that might 404.

If the registry also exposes a genuine, separately-declared homepage, put that in `homepage` as usual — `buildHover` already drops the `Homepage` line when it would just repeat the title link (as it does for JSR, which has no separate homepage of its own).

Set `repository` the same way when the registry exposes the package's source repository: `buildHover` shows it beside the `Homepage` link, labelled `GitHub` (with the GitHub mark in front of the word) when the URL is on `github.com` and `Repository` otherwise. Normalize whatever the registry declares into a browsable `https:` URL first — npm's `repository` field alone has half a dozen shapes, and [`normalizeRepositoryUrl`](packages/core/src/providers/repository.ts) flattens them (Composer's `source` record goes through it too). Leave `repository` unset rather than guessing a URL from the package name.
:::

:::kiritan{locale=ja}
### ホバータイトルをパッケージのレジストリページにリンクする

どのプロバイダーも、npm や JSR と同じようにホバーのタイトルをクリックできるようにしてください。タイトルがただのテキストのままのプロバイダーは追加しないでください。`resolve()` では、レジストリの URL の形に合うほうの `LicenseInfo` フィールドを設定します。

- `registryPackageName`: リンク先が本当に `https://www.npmjs.com/package/<name>/v/<version>` である場合(npmおよびnpm互換エイリアスのみ。それ以外はこれを設定すべきではありません)。
- `packagePageUrl`: それ以外のレジストリでのページの正確な URL。例: `https://crates.io/crates/<name>/<version>` や `https://pypi.org/project/<name>/<version>/`。JSRはこちらを使用しています。

[`packages/core/src/format.ts`](packages/core/src/format.ts) の `buildHover` はどちらか設定されている方を選び(両方設定されていれば `registryPackageName` が優先)、`` `name@version` `` というタイトルに自動でリンクを付けます。このリンクを自分で組み立てないでください。設定するときに大事な点が2つあります。

- **エイリアスを先に解決する。** リンクはローカルのマニフェストキーではなく、実際のレジストリパッケージを指す必要があります。npmプロバイダーが `registryPackageName` を設定する前に `npm:` エイリアスを実際のパッケージまでたどっている処理を参照してください(`packages/core/src/providers/npm/index.ts`)。
- **そのレジストリに実在しないものにリンクしない。** `file:`/`git`/ローカルパスの依存関係や、確信が持てないものについては、404になり得るURLにリンクするより、両方のフィールドを未設定のままにしてください。

レジストリが本当に別途宣言されたホームページを公開している場合は、通常どおり `homepage` に設定してください。`buildHover` は、`Homepage` の行がタイトルのリンクと同じ URL になる場合はその行を表示しません(独自のホームページを持たない JSR がこれに当たります)。

レジストリがパッケージのソースリポジトリも公開している場合は、同じように `repository` を設定してください。`buildHover` はそれを `Homepage` リンクの横に表示し、URL が `github.com` のものなら GitHub のロゴ付きで `GitHub`、それ以外なら `Repository` というラベルで表示します。レジストリが宣言する値は、まずブラウザで開ける `https:` URLに正規化してください。npm の `repository` フィールドだけでも6種類ほどの書き方があり、[`normalizeRepositoryUrl`](packages/core/src/providers/repository.ts) がそれらを1つの形にそろえます。Composer の `source` レコードもこの関数で処理します。URL をパッケージ名から推測して作らず、分からないときは `repository` を未設定のままにしてください。
:::

:::kiritan{locale=en}
## Documentation and i18n

`README.md`, `README.ja.md`, `CONTRIBUTING.md` and `CONTRIBUTING.ja.md` are generated by [Kiritan](https://github.com/otnc/kiritan) from the base sources in [`i18n/`](i18n/) — never hand-edit a generated file, it gets silently overwritten by the next build. Edit `i18n/README.base.md` or `i18n/CONTRIBUTING.base.md` instead, then run:

```sh
npm run docs:build   # regenerate every localized document
npm run docs:check   # verify nothing is left missing/stale
```

See [AGENTS.md](AGENTS.md) and the Kiritan skill installed at [`.agents/skills/kiritan`](.agents/skills/kiritan/SKILL.md) for the full directive syntax and CLI reference.

README tables use the project-specific `::docs-table{id=...}` directive. Their shared cells and translations live together in [`i18n/supported-languages.json`](i18n/supported-languages.json), [`i18n/editors.json`](i18n/editors.json), [`i18n/commands.json`](i18n/commands.json) and [`i18n/settings.json`](i18n/settings.json). Each table's `columns` keys determine its column order; use a string for shared cells and `{ "en": "…", "ja": "…" }` for translated cells. Cells can contain Markdown links and code spans.

Command rows are keyed by command ID, and setting rows by setting ID. Their titles, setting names, default values and row order come from [`packages/vscode-extension/package.json`](packages/vscode-extension/package.json); edit the descriptions in the table files. `docs:build` fails if a command or setting has no documentation entry or an entry refers to a removed ID. The `npm.sections` row uses `defaultSummary` with `%{count}` to describe the array default without repeating its length.

The renderer in [`i18n/readme-renderer.mjs`](i18n/readme-renderer.mjs) expands table directives during parsing. Ordinary prose stays in the base files, with each English section next to its Japanese counterpart. Keep identical code examples and other shared content outside locale blocks so they only need editing once.
:::

:::kiritan{locale=ja}
## ドキュメントとi18n

`README.md`、`README.ja.md`、`CONTRIBUTING.md`、`CONTRIBUTING.ja.md` は [Kiritan](https://github.com/otnc/kiritan) によって [`i18n/`](i18n/) 内のベースソースから生成されます。生成されたファイルは直接編集しないでください。次のビルドで警告なしに上書きされます。代わりに `i18n/README.base.md` や `i18n/CONTRIBUTING.base.md` を編集してから、以下を実行してください。

```sh
npm run docs:build   # ローカライズされたドキュメントをすべて再生成する
npm run docs:check   # 未翻訳・古くなった内容が残っていないか確認する
```

ディレクティブの構文やCLIリファレンスの詳細については、[AGENTS.md](AGENTS.md) と [`.agents/skills/kiritan`](.agents/skills/kiritan/SKILL.md) にインストールされているKiritanのスキルを参照してください。

READMEの表には、このプロジェクト独自の `::docs-table{id=...}` を使います。共通のセルと翻訳は [`i18n/supported-languages.json`](i18n/supported-languages.json)、[`i18n/editors.json`](i18n/editors.json)、[`i18n/commands.json`](i18n/commands.json)、[`i18n/settings.json`](i18n/settings.json) で管理します。列の順序は各ファイルの `columns` のキー順で決まります。共通のセルは文字列で、翻訳するセルは `{ "en": "…", "ja": "…" }` で書きます。セルにはMarkdownのリンクやコード表記も使えます。

コマンドの行はコマンドID、設定の行は設定IDをキーにします。コマンド名、設定名、初期値、行の順序は [`packages/vscode-extension/package.json`](packages/vscode-extension/package.json) から取得するため、表のファイルでは説明文を編集します。追加したコマンドや設定の説明がない場合や、削除したIDの説明が残っている場合は、`docs:build` がエラーになります。`npm.sections` の行は、`defaultSummary` に `%{count}` を使って配列の初期値を説明するため、要素数を書き直す必要はありません。

[`i18n/readme-renderer.mjs`](i18n/readme-renderer.mjs) のレンダラーが、解析時に表のディレクティブを展開します。通常の文章はbaseファイルで管理し、英語の節と対応する日本語の節を隣に置きます。同じコード例などの共通部分は言語別ブロックの外に置き、一度の編集で済むようにします。
:::

:::kiritan{locale=en}
## Agent skills

AI coding agents get extra instructions ("skills") from [`.agents/skills/`](.agents/skills/) via the [`skills` CLI](https://www.npmjs.com/package/skills) (`npx skills`). Only `.agents/skills/` and [`skills-lock.json`](skills-lock.json) are committed — that's the canonical copy. Every other location a given agent might look in (`.claude/skills/`, `agent/skills/`, …) is a generated symlink or copy and is gitignored; recreate them after cloning with:
:::

:::kiritan{locale=ja}
## エージェント向けスキル

AI コーディングエージェント向けの追加の指示(スキル)は、[`skills` CLI](https://www.npmjs.com/package/skills)(`npx skills`)で [`.agents/skills/`](.agents/skills/) に入れています。コミットしているのは `.agents/skills/` と [`skills-lock.json`](skills-lock.json) だけです。各エージェントが参照するほかの場所(`.claude/skills/`、`agent/skills/` など)は、ここから作られるシンボリックリンクかコピーで、gitignore しています。クローンしたあとは、次のコマンドで作り直してください。
:::

```sh
npx skills experimental_install
```

:::kiritan{locale=en}
To add a new skill:
:::

:::kiritan{locale=ja}
新しいスキルを追加するには:
:::

```sh
npx skills add <owner>/<repo> --agent '*' -y
```

:::kiritan{locale=en}
This clones the source, copies the canonical file into `.agents/skills/<name>/`, symlinks or copies it into whichever agent directories exist locally, and records the source and its hash in `skills-lock.json`. Only commit the `.agents/skills/` and `skills-lock.json` changes — leave the other generated agent directories untracked (see [`.gitignore`](.gitignore)).
:::

:::kiritan{locale=ja}
このコマンドはソースをクローンし、スキルのファイルを `.agents/skills/<name>/` にコピーします。さらに、ローカルにある各エージェント用のディレクトリにシンボリックリンクかコピーを作り、`skills-lock.json` にソースとハッシュを記録します。コミットするのは `.agents/skills/` と `skills-lock.json` の変更だけです。ほかのエージェント用ディレクトリは追跡しないでください([`.gitignore`](.gitignore) を参照)。
:::

:::kiritan{locale=en}
## Development

```sh
npm install
npm run watch:vscode # esbuild in watch mode
# press F5 in VS Code to launch the Extension Development Host
```

Two launch configurations are contributed. **Run Extension** opens an empty Extension Development Host; **Run Extension (MoonBit sample)** opens [`test/fixtures/moonbit-workspace/`](test/fixtures/moonbit-workspace/) in it, which is a two-member `moon.work` holding one manifest of each format plus an unpacked `.mooncakes` module, so the annotations are visible the moment the host finishes loading. Either way, `File > Open Folder` in the host switches to a real project.

```sh
npm run format:check     # prettier --check .
npm run lint             # eslint .
npm run check-types      # tsc --noEmit
npm test                 # unit tests, against real lockfile fixtures
npm run test:integration # runs the extension inside a real VS Code
npm run package           # build a .vsix
```

The lockfiles in [`test/fixtures/lockfiles/`](test/fixtures/lockfiles/) were produced by really running `npm`, `pnpm`, `yarn` (classic and berry) and `bun` against the same manifest, so the parsers are tested against the real thing rather than hand-written samples.

`npm test` runs Vitest directly against TypeScript source — there is no compile step to run first for it. `packages/vscode-extension`'s suite additionally loads the bundled `dist/extension.js` when it exists, because bundling can break the extension on its own: a dependency whose entry point defers its `require()` calls to runtime resolves fine against source and then fails inside the extension host. Run `npm run compile` first to exercise that check instead of silently skipping it.

Cargo, MoonBit, Go and Composer each get their own integration workspace, with `Cargo.toml`, `moon.mod` and `go.mod` associated to plaintext so that dispatch cannot quietly come to depend on a language registration (`composer.json` stays JSON, which checks that the npm provider does not claim it). It checks automatic activation before opening a document or calling any extension command, then tests URI-based workspace/lockfile reads, cached metadata, Hover links, unsaved parsing and settings. Registry access is disabled in this fixture. To exercise the minimum host, set `PLV_VSCODE_VERSION=1.90.0` when running `npm run test:integration`; otherwise the current stable host is used.

Run `npm run format` before committing; CI enforces `format:check` and `lint`.
:::

:::kiritan{locale=ja}
## 開発

```sh
npm install
npm run watch:vscode # esbuildをwatchモードで実行
# VS CodeでF5を押すとExtension Development Hostが起動します
```

2つの起動構成が用意されています。**Run Extension** は空のExtension Development Hostを開きます。**Run Extension (MoonBit sample)** はその中で [`test/fixtures/moonbit-workspace/`](test/fixtures/moonbit-workspace/) を開きます。これは各フォーマットのマニフェストを1つずつと、展開済みの `.mooncakes` モジュールを持つ、2メンバー構成の `moon.work` です。そのため、ホストの起動が終わるとすぐに注釈を確認できます。どちらの場合も、ホスト内で `File > Open Folder` を実行すれば実際のプロジェクトに切り替えられます。

```sh
npm run format:check     # prettier --check .
npm run lint             # eslint .
npm run check-types      # tsc --noEmit
npm test                 # 実際のロックファイルフィクスチャに対するユニットテスト
npm run test:integration # 実際のVS Code内で拡張機能を実行するテスト
npm run package           # .vsixをビルド
```

[`test/fixtures/lockfiles/`](test/fixtures/lockfiles/) 内のロックファイルは、同じマニフェストに対して実際に `npm`、`pnpm`、`yarn`(classicとberry)、`bun` でインストールして生成したものです。そのため、パーサーは手書きのサンプルではなく実物に対してテストされています。

`npm test` はTypeScriptのソースに対して直接Vitestを実行します。事前にコンパイルする必要はありません。`packages/vscode-extension` のテストスイートは、加えてビルド済みの `dist/extension.js` が存在する場合はそれも読み込みます。バンドル自体が拡張機能を壊すことがあるためです。エントリーポイントが `require()` の呼び出しを実行時まで遅延させる依存関係は、ソースに対しては問題なく解決されても、拡張機能ホスト内では失敗することがあります。このチェックをスキップさせずに実行するには、先に `npm run compile` を実行してください。

Cargo、MoonBit、Go、Composerはそれぞれ専用のIntegrationテスト用ワークスペースを持ち、`Cargo.toml`、`moon.mod`、`go.mod` はプレーンテキストに関連付けられています。プロバイダーの振り分けが言語の登録に依存していないことを確かめるためです。`composer.json` は JSON のままにして、npm プロバイダーが処理しないことを確認しています。ドキュメントを開いたり拡張機能のコマンドを呼び出したりする前の自動アクティベーションを確認したうえで、URIベースのワークスペース/ロックファイルの読み込み、キャッシュされたメタデータ、ホバーのリンク、未保存のパース、設定をテストします。このフィクスチャではレジストリへのアクセスは無効化されています。最小サポートのホストで動作確認するには、`npm run test:integration` を実行する際に `PLV_VSCODE_VERSION=1.90.0` を設定してください。指定しない場合は現在の安定版ホストが使用されます。

コミット前に `npm run format` を実行してください。CIでは `format:check` と `lint` が強制されます。
:::

:::kiritan{locale=en}
## Testing

Each test suite runs in the environment it exercises.

- **CLI smoke tests** run the built CLI as a separate process. Run `npm run compile:cli`, then `node --test packages/cli/test/cli.test.mjs`.

- **Unit tests** run with Vitest, one project per package (`vitest.config.ts` at the repo root wires the two together via `test.projects`). [`packages/core/test/*.test.ts`](packages/core/test/) imports provider/cache/format source directly — no compile step, no real `vscode` at all for most of it, since these tests exercise the `ProviderHost`/`FileSystemLike`/`UriLike` abstractions through an in-memory fake host ([`test/support/fakeHost.ts`](packages/core/test/support/fakeHost.ts)) rather than any editor. The handful of `config.ts`/`log.ts`/`format.ts` calls that still touch real `vscode` APIs as values (`workspace.getConfiguration`, `window.createOutputChannel`, `MarkdownString`) go through a small stub aliased in as `"vscode"` via `vitest.config.ts`'s `resolve.alias` ([`test/support/vscodeStub.ts`](packages/core/test/support/vscodeStub.ts)). [`packages/vscode-extension/test/unit/*.test.ts`](packages/vscode-extension/test/unit/) tests `Annotator` and `extension.ts` against a fuller `vscode` stub of its own (same aliasing approach, plus `Uri`/decorations/commands/etc.) and also loads the real bundled `dist/extension.js` when it exists, through a `Module._load` patch scoped to that one test file — bundling can break the extension on its own, and that require() is the only way to exercise the actual shipped output rather than source.
- **Integration tests** ([`packages/vscode-extension/test/integration/*.test.ts`](packages/vscode-extension/test/integration/)) run inside a real VS Code via `@vscode/test-cli`. They're compiled by that package's own `tsc` pass (`npm run build-tests`) rather than run through Vitest, since Vitest cannot run inside the real extension host process.

[`test/fixtures/`](test/fixtures/) contains shared lockfiles and sample workspaces produced by running npm, pnpm, Yarn, and Bun.

When adding a provider or changing resolution logic, add a unit test next to the existing ones in [`packages/core/test/`](packages/core/test/), following whichever of `npm.test.ts` (npm/JSR), `crates.test.ts` (Cargo), `moonbit.test.ts` (MoonBit) or `go.test.ts` (Go), `rubygems.test.ts` (Ruby), `composer.test.ts` (Composer), `pypi.test.ts` (Python) or `emela.test.ts` (Emela) matches your ecosystem's shape. Reach for an integration test only when the behavior genuinely needs a real VS Code host (activation, `vscode.workspace.fs`, real settings) — the suites build on the fixtures under [`test/fixtures/workspace/`](test/fixtures/workspace/), [`test/fixtures/cargo-workspace/`](test/fixtures/cargo-workspace/), [`test/fixtures/moonbit-workspace/`](test/fixtures/moonbit-workspace/), [`test/fixtures/go-workspace/`](test/fixtures/go-workspace/), [`test/fixtures/ruby-workspace/`](test/fixtures/ruby-workspace/) and [`test/fixtures/composer-workspace/`](test/fixtures/composer-workspace/).
:::

:::kiritan{locale=ja}
## テスト

テストの対象に合わせて実行環境を分けています。

- **CLI のスモークテスト**は、ビルド済みの CLI を別プロセスで起動して動作を確かめます。`npm run compile:cli` のあとに `node --test packages/cli/test/cli.test.mjs` を実行してください。

- **ユニットテスト**はVitestで実行され、パッケージごとに1つのプロジェクトに分かれています(リポジトリルートの `vitest.config.ts` が `test.projects` で両者をまとめています)。[`packages/core/test/*.test.ts`](packages/core/test/) はプロバイダー・キャッシュ・フォーマット関連のソースを直接 import します。コンパイルは不要で、実際の `vscode` もほとんど使いません。これらのテストは特定のエディタではなく、インメモリのフェイクホスト([`test/support/fakeHost.ts`](packages/core/test/support/fakeHost.ts))を通じて `ProviderHost`/`FileSystemLike`/`UriLike` の抽象化そのものをテストしているためです。`config.ts`/`log.ts`/`format.ts` の中で依然として実際の `vscode` API を値として呼び出す一部分(`workspace.getConfiguration`、`window.createOutputChannel`、`MarkdownString`)は、`vitest.config.ts` の `resolve.alias` で `"vscode"` としてエイリアスした小さなスタブ([`test/support/vscodeStub.ts`](packages/core/test/support/vscodeStub.ts))経由で動きます。[`packages/vscode-extension/test/unit/*.test.ts`](packages/vscode-extension/test/unit/) は `Annotator` と `extension.ts` を、同じエイリアス方式によるより本格的な独自の `vscode` スタブ(`Uri`/デコレーション/コマンドなども含む)に対してテストし、加えてビルド済みの実際の `dist/extension.js` が存在する場合はそれも、そのテストファイルだけに限定した `Module._load` パッチ経由で読み込みます。バンドル自体が拡張機能を壊すことがあり、ソースではなく実際に配布するバンドルを確認できるのは、この `require()` だけだからです。
- **Integrationテスト**([`packages/vscode-extension/test/integration/*.test.ts`](packages/vscode-extension/test/integration/))は `@vscode/test-cli` を使って実際のVS Code内で実行します。Vitestではなく、そのパッケージ自身の `tsc` パス(`npm run build-tests`)でコンパイルされます。Vitestは実際の拡張機能ホストのプロセス内では実行できないためです。

[`test/fixtures/`](test/fixtures/) には、npm、pnpm、Yarn、Bun で生成したロックファイルとサンプルワークスペースを置いています。各テストで共通して使います。

プロバイダーの追加や解決ロジックの変更を行う際は、[`packages/core/test/`](packages/core/test/) 内の既存のテストの隣にユニットテストを追加してください。対象のエコシステムの形に近いもの、`npm.test.ts`(npm/JSR)、`crates.test.ts`(Cargo)、`moonbit.test.ts`(MoonBit)、`go.test.ts`(Go)、`rubygems.test.ts`(Ruby)、`composer.test.ts`(Composer)、`pypi.test.ts`(Python)、`emela.test.ts`(Emela)のいずれかに倣ってください。Integrationテストが必要になるのは、実際のVS Codeホスト(アクティベーション、`vscode.workspace.fs`、実際の設定)に本当に依存する挙動を検証する場合だけです。各テストスイートは [`test/fixtures/workspace/`](test/fixtures/workspace/)、[`test/fixtures/cargo-workspace/`](test/fixtures/cargo-workspace/)、[`test/fixtures/moonbit-workspace/`](test/fixtures/moonbit-workspace/)、[`test/fixtures/go-workspace/`](test/fixtures/go-workspace/)、[`test/fixtures/ruby-workspace/`](test/fixtures/ruby-workspace/)、[`test/fixtures/composer-workspace/`](test/fixtures/composer-workspace/) のフィクスチャを共通で使っています。
:::

:::kiritan{locale=en}
## Releasing

[`.github/workflows/release.yml`](.github/workflows/release.yml) is run by hand from the Actions tab. Give it a version, either a bump keyword (`patch`, `minor`, `major`, `prerelease`) or an explicit version like `1.0.0`, and it does the rest:

1. type-check, unit tests, and the integration suite in a real VS Code
2. bump `package.json`, and update `CHANGELOG.md` from Conventional Commits since the last tag
3. regenerate `README.md`/`README.ja.md`/`CONTRIBUTING.md`/`CONTRIBUTING.ja.md` from `i18n/*.base.md` (`npm run docs:build`), so a release never ships with generated docs that drifted out of sync
4. build the `.vsix`
5. publish to the VS Code Marketplace
6. commit (including any documentation rebuilt in step 3), tag and push, then create the GitHub Release with the `.vsix` attached
7. publish the same `.vsix` to [Open VSX](https://open-vsx.org/) in a separate job

Each registry is skipped automatically when its token is absent, so the workflow is usable before you have tokens. Add them as repository secrets:

- `VSCE_PAT`: an Azure DevOps PAT with the Marketplace → Manage scope, from <https://marketplace.visualstudio.com/manage>
- `OVSX_PAT`: an Open VSX access token that can publish to the `otoneko1102` namespace (see [Publishing Extensions](https://github.com/eclipse-openvsx/openvsx/wiki/Publishing-Extensions))
:::

:::kiritan{locale=ja}
## リリース

[`.github/workflows/release.yml`](.github/workflows/release.yml) は Actions タブから手動で実行します。バージョンとして、上げ方のキーワード(`patch`、`minor`、`major`、`prerelease`)か `1.0.0` のような具体的なバージョンを指定すると、あとはワークフローが次の処理を行います。

1. 型チェック、ユニットテスト、実際のVS Code上でのIntegrationテストスイートを実行
2. `package.json` をバンプし、最後のタグ以降のConventional Commitsから `CHANGELOG.md` を更新
3. `i18n/*.base.md` から `README.md`/`README.ja.md`/`CONTRIBUTING.md`/`CONTRIBUTING.ja.md` を再生成(`npm run docs:build`)。これにより、生成済みドキュメントがベースソースと同期しないままリリースされることがなくなります
4. `.vsix` をビルド
5. VS Code Marketplaceに公開
6. コミット(手順3で再生成されたドキュメントも含む)、タグ付け、push を行い、`.vsix` を添付した GitHub Release を作成
7. 別のジョブで、同じ `.vsix` を [Open VSX](https://open-vsx.org/) に公開

トークンが設定されていないレジストリへの公開は自動でスキップされるので、トークンを用意する前でもこのワークフローを使えます。トークンはリポジトリシークレットとして追加してください。

- `VSCE_PAT`: Marketplace → Manage スコープを持つ Azure DevOps の PAT。<https://marketplace.visualstudio.com/manage> で発行します
- `OVSX_PAT`: `otoneko1102` 名前空間に公開できる Open VSX のアクセストークン([Publishing Extensions](https://github.com/eclipse-openvsx/openvsx/wiki/Publishing-Extensions) を参照)
:::

:::kiritan{locale=en}
### Changelog

`CHANGELOG.md` is generated with [git-cliff](https://git-cliff.org) (config in [`cliff.toml`](cliff.toml)) from commit messages since the last tag, grouped by [Conventional Commits](https://www.conventionalcommits.org/) type — `feat` → Added, `fix` → Fixed, `perf` → Performance, `refactor`/`revert` → Changed. Everything else (`chore`, `docs`, `test`, `style`, `ci`, `build`, `release`, merge commits) is left out, the same way it always was when this was written by hand. Write commit subjects with that in mind — they end up as changelog lines close to verbatim.

To preview what the next release's entry would look like without touching anything:
:::

:::kiritan{locale=ja}
### 変更履歴

`CHANGELOG.md` は [git-cliff](https://git-cliff.org)(設定は [`cliff.toml`](cliff.toml))を使って、最後のタグ以降のコミットメッセージから[Conventional Commits](https://www.conventionalcommits.org/)のタイプ別に生成されます。対応は `feat` → Added、`fix` → Fixed、`perf` → Performance、`refactor`/`revert` → Changed です。それ以外(`chore`、`docs`、`test`、`style`、`ci`、`build`、`release`、マージコミット)は、手書きで管理していた頃と同じく載せません。コミットの件名はほぼそのまま変更履歴の行になるので、それを意識して書いてください。

ファイルを変更せずに、次のリリースのエントリを確認するには次のコマンドを実行します。
:::

```sh
npx git-cliff --unreleased --tag vX.Y.Z
```

:::kiritan{locale=en}
Tagging happens only after publishing succeeded, so a failed release leaves no dangling tag. Tick `dry_run` to rehearse the whole pipeline without publishing, committing or tagging.

To publish locally instead, copy `.env.example` to `.env`, fill in `VSCE_PAT`, and run `npm run publish` (optionally `npm run publish -- patch`). This publishes to the VS Code Marketplace only.
:::

:::kiritan{locale=ja}
タグ付けは公開が成功したあとにだけ行うので、リリースが失敗してもタグは残りません。`dry_run` にチェックを入れると、公開、コミット、タグ付けをせずにパイプライン全体を試せます。

ローカルから公開するには、`.env.example` を `.env` にコピーして `VSCE_PAT` を設定し、`npm run publish` を実行してください(`npm run publish -- patch` のように上げ方も指定できます)。この方法で公開されるのは VS Code Marketplace だけです。
:::
