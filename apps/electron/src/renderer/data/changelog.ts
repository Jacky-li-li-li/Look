// ============================================================
// CHANGELOG — 版本记录（设置 → 关于 页展示）
//
// 每次发版时在数组头部追加一条。items 面向用户描述"改了什么、
// 对你有什么影响"，不要写内部实现细节。ja 缺省时回退到 en。
// ============================================================

export interface ChangelogItem {
	zh: string;
	en: string;
	ja?: string;
}

export interface ChangelogEntry {
	version: string;
	/** YYYY-MM-DD */
	date: string;
	items: ChangelogItem[];
}

export const CHANGELOG: ChangelogEntry[] = [
	{
		version: "2.7.2",
		date: "2026-12-06",
		items: [
			{
				zh: "运行时升级到 pi 1.4.0，默认引擎不变，仍不可切换",
				en: "Runtime upgraded to pi 1.4.0; the default engine is unchanged and still not switchable",
				ja: "ランタイムを pi 1.4.0 に更新しました。既定エンジンは従来どおりで、切り替えはできません",
			},
			{
				zh: "路径与导入更安全：敏感目录不会被拷进共享区；同时只运行一个应用实例",
				en: "Safer paths and imports: sensitive directories are not copied into the shared area; only one app instance runs at a time",
				ja: "パスとインポートをより安全に：機微なディレクトリは共有領域にコピーされません。同時に起動できるアプリは 1 つのインスタンスだけです",
			},
			{
				zh: "本地配置更稳妥：设置、密钥、MCP、即时通讯等文件损坏时会先备份再回退，避免直接覆盖",
				en: "Safer local config: if Settings, secrets, MCP, or IM files are corrupt, they are backed up before falling back, instead of being overwritten in place",
				ja: "ローカル設定をより安全に：設定、秘密情報、MCP、IM などのファイルが破損している場合は、直接上書きせず、バックアップしてからフォールバックします",
			},
			{
				zh: "稳定性：初始化过程中被关闭的会话会正确回收；更改权限模式时会正确识别草稿会话",
				en: "Stability: sessions closed during startup are disposed cleanly; permission mode changes correctly recognize draft sessions",
				ja: "安定性：初期化中に閉じられたセッションは正しく回収されます。権限モードの変更時に下書きセッションを正しく認識します",
			},
		],
	},
	{
		version: "2.7.1",
		date: "2026-10-13",
		items: [
			{
				zh: "运行时底座收敛：会话与界面调用统一经 RuntimePort，默认仍用现有引擎，行为与 2.7.0 一致",
				en: "Runtime foundation tightened: session and UI calls go through RuntimePort; the default engine is unchanged, so behavior matches 2.7.0",
				ja: "ランタイム基盤を整理：セッションと UI 呼び出しを RuntimePort 経由に統一。既定エンジンは従来どおりで、挙動は 2.7.0 と同じです",
			},
			{
				zh: "飞书消息队列停止更干净：停止会话时会先取消排队中的任务，再中止进行中的回复",
				en: "Cleaner Lark stop: aborting a session cancels queued chat tasks first, then stops the in-flight reply",
				ja: "Lark の停止をより確実に：セッション中止時は待機中のチャットタスクを先に取り消し、進行中の返信を止めます",
			},
			{
				zh: "工程护栏加强：业务层与共享包不得直接依赖引擎实现，降低误改边界的风险",
				en: "Stronger engineering guards: services and shared packages must not import the engine implementation directly, reducing accidental boundary leaks",
				ja: "エンジニアリングガードを強化：サービス層と共有パッケージがエンジン実装を直接依存できないようにし、境界の誤変更リスクを下げます",
			},
		],
	},
	{
		version: "2.7.0",
		date: "2026-10-11",
		items: [
			{
				zh: "安全加固：主窗口与文件查看器开启沙箱，并校验来自界面的调用；打开 http 外链前会先确认，密钥无法加密保存时设置页会明确提示",
				en: "Security hardening: the main window and file viewer now run sandboxed with sender checks on UI calls; opening http links asks for confirmation, and Settings warns when secrets cannot be stored encrypted",
				ja: "セキュリティ強化：メインウィンドウとファイルビューアをサンドボックス化し、UI からの呼び出しを検証。http の外部リンクは確認後に開き、秘密情報を暗号化保存できない場合は設定画面で明示的に警告します",
			},
			{
				zh: "MCP 与权限更稳妥：自动发现的第三方 MCP 默认关闭（已有安装会保留你原先启用的项）；危险 shell 命令不再支持「始终允许」，也不会一键放开整场会话的全部工具",
				en: "Safer MCP and permissions: auto-discovered third-party MCP configs stay off by default (existing installs keep what you already enabled); dangerous shell commands no longer support Always Allow, and one-click elevating an entire session is gone",
				ja: "MCP と権限をより安全に：自動検出したサードパーティ MCP は既定でオフ（既存インストールでは以前有効にしたものは維持）。危険なシェルコマンドは「常に許可」できず、セッション全体のツールを一括解放する操作もなくなりました",
			},
			{
				zh: "退出与资源更干净：内置浏览器等资源会在退出时回收；若清理卡住，约 5 秒后会强制退出，避免应用挂住",
				en: "Cleaner shutdown: built-in browser and related resources are disposed on quit; if cleanup stalls, the app force-exits after about 5 seconds instead of hanging",
				ja: "終了時のリソース回収を改善：内蔵ブラウザなどを終了時に解放。クリーンアップが止まっても約 5 秒後に強制終了し、アプリがハングしにくくなりました",
			},
			{
				zh: "工程门槛升级：开发与发布统一要求 Node 22.19；正式发版前会跑完整检查，nightly 在无 API 密钥时自动跳过相关测试",
				en: "Higher engineering bar: Node 22.19 is required for development and release; full checks run before shipping, and nightly LLM tests skip cleanly when no API key is set",
				ja: "開発・リリースの基準を引き上げ：Node 22.19 を統一要件に。正式リリース前にフルチェックを実行し、API キーがない場合は nightly の LLM テストを安全にスキップします",
			},
		],
	},
	{
		version: "2.6.1",
		date: "2026-08-30",
		items: [
			{
				zh: "性能优化：长时间流式生成时侧栏与会话列表不再每帧重复渲染，界面更流畅；应用退出不再被子会话的告警定时器拖住",
				en: "Performance: the sidebar and session list no longer re-render every frame during long streaming runs, keeping the UI smooth; quitting is no longer delayed by subagent alert timers",
				ja: "パフォーマンス改善：長時間のストリーミング中もサイドバーとセッションリストが毎フレーム再描画されなくなり、UI が滑らかに。サブエージェントのアラートタイマーによってアプリ終了が遅れる問題も修正",
			},
			{
				zh: "稳定性：修复启动窗口内会话/项目列表推送与拉取交错可能导致的列表闪变；MCP 配置文件解析错误现在会在 MCP 面板中显示，不再静默失效",
				en: "Stability: fixed list flicker caused by push/pull interleaving during startup; MCP config parse errors are now shown in the MCP panel instead of failing silently",
				ja: "安定性：起動時にセッション・プロジェクトリストのプッシュとプルの競合で発生し得たちらつきを修正。MCP 設定ファイルの解析エラーは MCP パネルに表示され、静かに無効化されることはなくなりました",
			},
		],
	},
	{
		version: "2.6.0",
		date: "2026-08-27",
		items: [
			{
				zh: "界面全面焕新：欢迎页与空状态加入「所见即所思」衬线品牌标语与水墨晕染背景；右侧面板升级为玻璃材质抽屉，标签页带图标与胶囊徽标，变更列表与文件树交互更精致（悬停材质、选中指示条、图标随状态点亮）",
				en: "A refreshed UI: the welcome and empty states now feature the serif “What you see is what you think” brand tagline over an ink-wash gradient; the right panel is a frosted-glass drawer with icon tabs and pill badges; the changes list and file trees got finer interactions (surface hover, selection indicator, state-aware icon tinting)",
				ja: "UI を一新：ウェルカム・空状態にセリフ体のブランドタグラインと水墨グラデーション背景を追加。右パネルはガラス素材のドロワーに、タブにはアイコンとピル型バッジを採用。変更リストとファイルツリーのインタラクションも洗練されました（ホバー素材、選択インジケーター、状態に応じたアイコンのハイライト）",
			},
			{
				zh: "修复切换会话时上一个会话短暂闪烁的问题：会话选中现在保持纯视图状态，不再参与侧栏排序计算，折叠项目内切换会话更稳定",
				en: "Fixed a flicker of the previously selected session when switching sessions: selection is now a pure view state that no longer affects sidebar ordering, so switching inside collapsed projects is stable",
				ja: "セッション切り替え時に前のセッションが一瞬ちらつく問題を修正：選択状態を純粋なビュー状態とし、サイドバーの並び順に影響しないようにしたため、折りたたみプロジェクト内での切り替えが安定しました",
			},
		],
	},
	{
		version: "2.5.2",
		date: "2026-08-23",
		items: [
			{
				zh: "修复正式版使用语音输入时原生库加载失败（dlopen ENOTDIR）的问题：转写动态库改从解包后的真实路径加载，语音输入与本地转写在打包版恢复正常",
				en: "Fixed native library loading failure (dlopen ENOTDIR) when using voice input in the packaged app: the transcription library now loads from the unpacked path, so voice input and local transcription work in release builds",
				ja: "パッケージ版で音声入力時にネイティブライブラリの読み込みに失敗する問題（dlopen ENOTDIR）を修正：文字起こしライブラリを解凍済みパスから読み込むようにし、リリース版でも音声入力とローカル文字起こしが動作します",
			},
		],
	},
	{
		version: "2.5.1",
		date: "2026-08-23",
		items: [
			{
				zh: "修复模型下载长时间停留在 0% 的问题：官方源连接超时从 60 秒缩短到 10 秒，更快自动切换镜像源；新增下载停滞检测（30 秒无数据自动换源），下载建立连接期间显示「正在连接下载源…」而非误导性的 0%",
				en: "Fixed model downloads getting stuck at 0%: the connection timeout to the primary source is cut from 60s to 10s so the mirror fallback kicks in much faster; added stall detection (auto-switch after 30s without data), and the UI now shows “Connecting to source…” while the download is establishing",
				ja: "モデルダウンロードが 0% で止まる問題を修正：公式ソースの接続タイムアウトを 60 秒から 10 秒に短縮し、ミラーへの切替が素早く行われるように。30 秒データが届かないと自動でソースを切り替える停滞検知も追加し、接続中は「接続中…」と表示します",
			},
		],
	},
	{
		version: "2.5.0",
		date: "2026-08-23",
		items: [
			{
				zh: "本地语音转写：输入框新增麦克风按钮，支持边说边出字的流式听写与一次性转写，输出可切换简体/繁体中文；音视频文件也可直接转成文字稿并保存到项目共享区，全程本地推理、无需上传",
				en: "On-device speech transcription: a new mic button in the composer supports live streaming dictation and one-shot transcription (Simplified/Traditional Chinese output); audio and video files can also be transcribed to text and saved to the project shared area — everything runs locally, nothing is uploaded",
				ja: "ローカル音声文字起こし：入力欄にマイクボタンを追加。リアルタイムで文字化するストリーミング入力と一括文字起こしに対応し、簡体字／繁体字の出力を切り替え可能。音声・動画ファイルもテキスト化してプロジェクト共有エリアに保存。すべて端末内で処理され、アップロードはありません",
			},
			{
				zh: "媒体附件支持：音视频文件以附件形式按字节导入聊天，消息区直接渲染播放，不再因按文本读取而损坏二进制内容",
				en: "Media attachments: audio and video files attach to chat byte-for-byte, render and play inline in the message list, and are no longer corrupted by being read as text",
				ja: "メディア添付：音声・動画ファイルをそのまま添付としてチャットに追加でき、メッセージ内で再生表示されます。テキストとして読み込まれて壊れることはなくなりました",
			},
			{
				zh: "输入框新增附加文件按钮：点击即可选择文件转为附件，与拖拽共用同一附件通道",
				en: "New attach-file button in the composer: pick a file and it becomes an attachment, sharing the same pipeline as drag-and-drop",
				ja: "入力欄にファイル添付ボタンを追加：クリックでファイルを選択して添付に変換。ドラッグ＆ドロップと同じ仕組みで処理されます",
			},
			{
				zh: "草稿便利贴展开状态持久化：重启后恢复上次的展开/收起偏好，随手点击聊天区不再覆盖你的展开选择",
				en: "Draft sticky notes remember their expanded state across restarts; casually clicking elsewhere no longer overrides your pinned expansion preference",
				ja: "下書き付箋の展開状態を記憶：再起動後も前回の展開／折りたたみ設定を復元。ほかの場所をクリックしても展開の選択が上書きされなくなりました",
			},
		],
	},
	{
		version: "2.4.0",
		date: "2026-08-22",
		items: [
			{
				zh: "主题系统重构：配色主题与明暗模式解耦，现在可独立选择固定配色主题（暖阳/黛蓝/森林/暮紫等家族）与全局明暗模式，主题选择更清晰、风格切换不再互相影响",
				en: "Theme system rebuilt: color themes and light/dark mode are now decoupled — pick a fixed color family (warm sun, ink blue, forest, dusk purple, …) and a global light/dark mode independently, so switching styles no longer interferes with your palette",
				ja: "テーマシステムを再構築：配色テーマとライト／ダークモードを分離し、固定配色テーマ（サンセット・インクブルー・フォレスト・ダスクパープルなど）と全体の明暗モードをそれぞれ独立に選択可能に。スタイル切替が配色に影響しなくなりました",
			},
			{
				zh: "草稿页重设为便签墙布局：所有草稿以便签卡片形式铺陈在墙面上，随手记录、一目了然，并适配多语言",
				en: "Drafts page redesigned as a sticky-note wall: every draft is now a note card laid out on the wall, easy to scan and capture on the fly, with localization support",
				ja: "下書きページを付箋ウォール風に刷新：すべての下書きがカード形式で壁面に並び、パッと見渡せて手軽に記録できます。多言語対応も追加",
			},
			{
				zh: "文件查看器全面重构：拆分为独立模块并新增侧边目录（TOC）、悬浮面板与代码高亮，大文件打开更流畅稳定",
				en: "File viewer rebuilt from the ground up: now split into modular pieces with a side table of contents, floating panel, and code highlighting — opening large files is smoother and more reliable",
				ja: "ファイルビューアを全面再構築：モジュール化に加え、サイド目次（TOC）・フローティングパネル・コードハイライトを新設。大きなファイルもよりスムーズで安定して開けます",
			},
			{
				zh: "新增 OAuth 网页授权登录流程，支持通过浏览器完成第三方授权登录",
				en: "New OAuth web authorization flow: third-party sign-in can now be completed through an in-app browser window",
				ja: "OAuth のウェブ認証フローを新設：アプリ内ブラウザから第三者サービスへの承認ログインが可能に",
			},
			{
				zh: "多项稳定性修复：浏览器自动化 CDP 代际失效、停止操作（/stop）兜底、消息滚动竞态、飞书 legacy 绑定去重等问题一并修复",
				en: "Stability fixes: browser automation CDP generation invalidation, a /stop fallback, message scroll race conditions, and Lark legacy binding dedup are all fixed",
				ja: "安定性を修正：ブラウザ自動化の CDP 世代無効化、/stop フォールバック、メッセージスクロールの競合、Lark レガシー binding の重複などを修正",
			},
		],
	},
	{
		version: "2.3.5",
		date: "2026-08-16",
		items: [
			{
				zh: "内置浏览器全面重构：改用系统级 WebContentsView 渲染，与主窗口布局无缝融合，可拖出为独立 Dock 面板；浏览器自动化改为 browser-use 风格（编号快照 + 语义化交互工具），操作更直观稳定；并修复密码快照脱敏、页面视图意外消失后自动复活、停止操作及时透传、重定向仅允许白名单地址等问题",
				en: "Built-in browser rebuilt: it now renders in a system-level WebContentsView that blends into the main window layout and can pop out as its own Dock panel; browser automation moved to a browser-use style (numbered snapshots + semantic interaction tools) that is more intuitive and reliable; also fixed password masking in snapshots, auto-reviving lost page views, prompt stop propagation, and restricting redirects to a whitelist",
				ja: "内蔵ブラウザを全面再構築：システムレベルの WebContentsView で描画しメインウィンドウのレイアウトに自然に統合、独立した Dock パネルとして切り離しも可能。ブラウザ自動化は browser-use スタイル（番号付きスナップショット＋意味的操作ツール）に刷新し、より直感的で安定。パスワードのスナップショットをマスク表示、消えたページビューは自動復活、停止操作は即時反映、リダイレクトはホワイトリストのみ許可に修正",
			},
			{
				zh: "主题系统扩展：新增 4 大家族共 8 款配色变体，设置页以预览卡片直观选择，一键切换全新视觉风格",
				en: "Theme system expanded: 4 new families with 8 color variants total, each shown as a live preview card in Settings — pick a whole new look in one click",
				ja: "テーマを拡張：4 ファミリー・全 8 バリエーションの配色を追加。設定ページのプレビューカードで直感的に選び、ワンクリックで新しい見た目に切り替え",
			},
			{
				zh: "飞书桥接多项修复：消息发送串行化避免乱序、停止按钮状态更准确、权限范围收窄、测试消息支持指定应用、超时时间可配置",
				en: "Lark bridge fixes: message sends are serialized to prevent out-of-order delivery, the stop button state is more accurate, permission scopes are narrowed, test messages can target a specific app, and timeouts are configurable",
				ja: "Lark 連携を修正：メッセージ送信を直列化して順序崩れを防止、停止ボタンの状態を正確化、権限スコープを縮小、テストメッセージはアプリ指定をサポート、タイムアウトも設定可能に",
			},
			{
				zh: "聊天界面多项打磨：你的消息改为气泡样式（墨洗底色 + 发丝描边 + 指向头像的尾巴）；「本轮变更」卡片精简为单行头部并加入 diffstat 块状仪表；AskUserQuestion 面板改为底部覆盖层更顺手；回到底部按钮改用可见的弹簧动画并修正贴底判定",
				en: "Chat polish: your messages are now bubbles with an ink-wash background, hairline border, and a tail pointing at the avatar; the per-turn change card got a single-line header with a diffstat block meter; AskUserQuestion now appears as a bottom overlay for easier interaction; the scroll-to-bottom button uses a visible spring animation with a fixed bottom-detection",
				ja: "チャット UI を磨き込み：自分のメッセージは墨染め風の背景＋ヘアライン枠＋アバターを指すしっぽ付きバブルに。「今回の変更」カードは単一行ヘッダー＋diffstat ブロックメーターに刷新。AskUserQuestion は下部オーバーレイになり操作しやすく。最下部へ戻るボタンは目に見えるスプリングアニメーションに変更し、貼り付き判定も修正",
			},
			{
				zh: "会话响应更跟手：切换模型、发送消息不再等待会话初始化完成，意图先行立即生效；外部文件拖入输入框自动转为附件，粘贴图片/文件以附件形式内联注入，历史附件卡片兼容更多数据形态",
				en: "Snappier sessions: switching models or sending a message no longer waits for session startup — intent takes effect immediately; dragging external files into the composer turns them into attachments, pasted images/files attach inline, and historical attachment cards handle more data shapes",
				ja: "セッションの操作感を改善：モデル切り替えやメッセージ送信がセッション初期化を待たず即時反映。外部ファイルを入力欄にドラッグすると添付に変換、画像・ファイルの貼り付けもインラインで添付され、履歴の添付カードはより多くのデータ形式に対応",
			},
			{
				zh: "权限与安全强化：computer-use（电脑操控）仅在 macOS 上注册，其他平台不再出现无效工具；MCP 工具纳入审批拦截，敏感操作需经你确认",
				en: "Permission & security hardening: computer-use is now registered on macOS only, so other platforms no longer show a dead tool; MCP tools join the approval gate, so sensitive operations always ask for your confirmation",
				ja: "権限とセキュリティを強化：computer-use は macOS でのみ登録され、他のプラットフォームでは無効なツールが表示されません。MCP ツールも承認ゲートに組み込まれ、機密操作は必ず確認を求めます",
			},
		],
	},
	{
		version: "2.3.0",
		date: "2026-08-15",
		items: [
			{
				zh: "新建会话体验全面升级：点击新建后会话立即以最终形态出现，侧栏新会话从顶部丝滑淡入、其余行同步平滑下移，全程一次连贯动画；输入区模型行从第一帧稳定显示、不再闪跳，git 状态栏常驻底部也不会顶动输入框；模型名称完整展示、窄屏工具栏自动自适应。应用更新按钮改为纯图标：下载中显示环形进度，下载完成后变绿，点击即可重启",
				en: "New-session experience overhaul: sessions appear in their final form instantly; the sidebar row fades in from the top while existing rows glide down in one continuous animation. The composer model row stays stable from the first frame with no flicker, and the persistent git status bar no longer nudges the input. Model names display fully and the toolbar adapts on narrow windows. The update button is now icon-only: a circular progress ring while downloading, turning green when ready to restart",
				ja: "新規セッションの体験を刷新：作成と同時に最終形で表示され、サイドバーの新行は上部から滑らかにフェードイン、既存行は同期して下がる一体アニメーションに。入力エリアのモデル行は最初のフレームから安定表示でちらつきません。git ステータスバーを常設しても入力欄は動かず、モデル名は完全表示、狭いウィンドウではツールバーが自動調整。更新ボタンはアイコンのみになり、ダウンロード中は円形プログレス、完了すると緑色になりクリックで再起動します",
			},
		],
	},
	{
		version: "2.2.1",
		date: "2026-08-14",
		items: [
			{
				zh: "修复新建会话卡顿无响应：MCP 服务器连接改为后台进行，新建会话不再等待 MCP 就绪（工具连接完成后自动注册）；创建失败时现在会明确提示，连点也不会再产生重复会话",
				en: "Fixed slow, unresponsive new-session creation: MCP server connections now start in the background, so creating a session no longer waits for MCP servers to be ready (their tools register as they connect); failures now show a clear message and rapid clicks no longer create duplicate sessions",
				ja: "新規セッション作成の遅延・無反応を修正：MCP サーバーへの接続をバックグラウンド化し、セッション作成が MCP の準備を待たなくなりました（ツールは接続完了後に自動登録）。作成失敗時は明確なメッセージを表示し、連打による重複作成も防止します",
			},
		],
	},
	{
		version: "2.2.0",
		date: "2026-08-14",
		items: [
			{
				zh: "流式输出体验全面改版：状态行改用全新的思考动画（ThinkingOrb），思考过程实时增量展示、超高时自动折叠（可手动展开全部）；输出结束后思考与工具卡片自动归组折叠，滚动贴底跟随更跟手、结束不再回弹抖动",
				en: "Streaming output overhaul: a new animated status line (ThinkingOrb); thinking renders incrementally in real time and auto-collapses when tall (expand manually); thinking & tool cards auto-group into collapsible sections when a turn finishes; stick-to-bottom scrolling is smoother with no bounce at the end",
				ja: "ストリーミング出力を全面刷新：ステータス行に新しい思考アニメーション（ThinkingOrb）を採用。思考プロセスはリアルタイムに増分表示され、高さ超過時は自動で折りたたみ（手動で全展開可能）。ターン終了後は思考・ツールカードを自動グループ化して折りたたみ、貼り付きスクロールの追従性を高め終了時の跳ね返りを解消",
			},
			{
				zh: "新增草稿便利贴：随手写下的草稿以悬浮便利贴形式管理，不再丢失；输入区改为一整块容器，保存按钮移入底部工具条，界面更清爽",
				en: "New draft sticky notes: quick drafts are kept as floating sticky notes instead of getting lost; the composer is now one unified container with the save action in the bottom toolbar for a cleaner look",
				ja: "ドラフト付箋を追加：書きかけの下書きを浮かぶ付箋として管理し、内容を失いません。入力エリアは一体型コンテナになり、保存ボタンは下部ツールバーへ移動して見た目もすっきり",
			},
			{
				zh: "共享区支持树形浏览：项目共享文件按目录树展开查看，多会话并发读写草稿更安全",
				en: "Shared-area tree browsing: shared project files open as a browsable directory tree, and concurrent draft access across sessions is now safer",
				ja: "共有エリアをツリー表示に対応：共有ファイルをディレクトリツリーで展開・閲覧でき、複数セッションによるドラフトの同時読み書きがより安全に",
			},
			{
				zh: "变更 diff 展示升级：同一文件的多次修改正确合并为一份完整 diff，并按改动类型分开展示，审查代码更直观",
				en: "Change diff rendering upgraded: multiple edits to the same file now merge into one complete diff, and entries render by change type for clearer code review",
				ja: "変更 diff の表示を強化：同じファイルへの複数の編集を1つの完全な diff に正しく統合し、変更種別ごとに表示してコードレビューをより直感的に",
			},
			{
				zh: "多项稳定性修复：新建会话偶发无响应、会话生命周期竞态、IPC 路径安全加固，以及右侧 Dock 面板与侧边栏会话行的交互细节打磨",
				en: "Stability fixes: rare unresponsive new sessions, session lifecycle races, IPC path hardening, plus interaction polish for the right dock panel and sidebar session rows",
				ja: "安定性の修正：新規セッションがまれに応答しなくなる問題、セッションライフサイクルの競合を解消し、IPC パスをセキュリティ強化。右側 Dock パネルとサイドバーのセッション行の操作感も改善",
			},
		],
	},
	{
		version: "2.1.0",
		date: "2026-08-09",
		items: [
			{
				zh: "新增「变更」面板与会话变更卡片：会话结束后卡片列出本轮改动的文件，点开即可查看逐行 diff；右侧面板常驻「变更」tab 展示项目全部未提交改动（新增/修改/删除/未跟踪），并可一键打开文件查看完整对比",
				en: "New “Changes” panel & session change card: after a turn, a card lists every file the agent touched with inline diff previews; a permanent “Changes” tab in the right panel shows all uncommitted project changes (added/modified/deleted/untracked) and opens any file for a full comparison",
				ja: "「変更」パネルとセッション変更カードを追加：ターン終了後にエージェントが触ったファイル一覧がカードで表示され、行単位の diff をその場で確認可能。右パネルに常設の「変更」タブで未コミットの変更（追加/変更/削除/未追跡）を一覧し、ファイルをワンクリックで全差分比較で開けます",
			},
			{
				zh: "文件查看器升级为完整文件 diff 视图：打开有变更的文件时展示全部行（带行号），变更行以绿/红底色标注，连续未变更段落自动折叠可展开；编辑保存后 diff 实时刷新",
				en: "File viewer now shows a full-file diff view: every line with line numbers, changed lines highlighted in green/red, long unchanged runs auto-collapsed with an expand button; the diff refreshes immediately after you save edits",
				ja: "ファイルビューアを完全なファイル diff ビューに刷新：全行を行番号付きで表示し、変更行を緑/赤でハイライト、長い未変更区間は自動で折りたたみ展開ボタンで表示。保存後は diff が即座に更新されます",
			},
			{
				zh: "变更卡片新增「审核」按钮：一键让 Reviewer 子会话审查本轮代码变更，审查过程与结论在子会话中完整呈现；同一轮次重复点击不会重复创建审核会话",
				en: "New “Review” button on the change card: start a Reviewer sub-session to audit the current turn's code changes with full visibility in the conversation; clicking again on the same turn reopens the same review instead of duplicating it",
				ja: "変更カードに「レビュー」ボタンを追加：ワンクリックで Reviewer サブセッションが今回のコード変更をレビューし、過程と結論は会話内に完全表示。同じターンで再クリックしてもレビューセッションは重複作成されません",
			},
			{
				zh: "修复 @文件引用：@文件名 紧贴中文时也正确显示为文件标签（此前会退化为纯文本）；拖入文件到输入框时自动补空格，避免粘连",
				en: "Fixed @file references: a file tag now renders correctly even when @filename directly follows CJK text (it previously degraded to plain text); dragging a file into the input adds a separating space automatically",
				ja: "@ファイル参照を修正：@ファイル名 が日本語/中国語テキストに隣接していてもファイルタグとして正しく表示（従来はプレーンテキストに退化）。入力欄へのファイルドラッグ時に自動でスペースを補います",
			},
			{
				zh: "其他稳定性改进：点击不存在的文件路径显示友好提示而非报错页；Plan 模式的 AskUserQuestion 问答现可在任意权限模式使用，并新增 5 分钟超时兜底；重启后子会话层级与文件路径正确恢复",
				en: "More stability fixes: clicking a missing file path shows a friendly notice instead of an error page; AskUserQuestion now works in any permission mode with a 5-minute fallback timeout; sub-session hierarchy and file paths restore correctly after restart",
				ja: "その他の安定性改善：存在しないファイルパスをクリックするとエラーページではなく親切な通知を表示。AskUserQuestion が任意の権限モードで利用可能になり 5 分のフォールバックタイムアウトを追加。再起動後もサブセッション階層とファイルパスが正しく復元されます",
			},
			{
				zh: "Reviewer 默认 Agent 更新：审查者现在可以在你明确要求时直接修改代码（此前仅限只读）；版本升级将在下次启动时自动生效",
				en: "Reviewer default agent updated: the reviewer can now edit code directly when you explicitly ask it to (previously read-only); the upgrade applies automatically on next launch",
				ja: "Reviewer デフォルトエージェントを更新：レビュー担当者があなたの明示的な指示でコードを直接修正できるようになりました（従来は読み取り専用）。アップグレードは次回起動時に自動適用されます",
			},
		],
	},
	{
		version: "2.0.0",
		date: "2026-08-09",
		items: [
			{
				zh: "新增文件查看器 Dock 面板：点击文件后直接在主窗口右侧面板中打开，面板宽度可拖拽并自动记忆；可与独立查看器窗口双向切换（合并到主窗口 / 弹出为独立窗口）",
				en: "New file viewer Dock panel: files open in a docked panel on the right side of the main window with a draggable, remembered width; swap freely between the docked panel and a standalone viewer window",
				ja: "ファイルビューアの Dock パネルを追加：ファイルがメインウィンドウ右側のパネルで開き、幅はドラッグで調整でき自動で記憶。パネルと独立ビューアウィンドウを相互に切り替え可能",
			},
			{
				zh: "支持只读查看项目目录以外的文件：打开项目外文件时显示「项目外 · 只读」标识，编辑与保存保持禁用，临时文件也能放心查看",
				en: "You can now open files outside the current project in read-only mode, with an “Outside project · Read-only” badge; editing and saving stay disabled",
				ja: "プロジェクト外のファイルも読み取り専用で閲覧可能に：「プロジェクト外・読み取り専用」バッジを表示し、編集・保存は無効のまま安全に閲覧できます",
			},
			{
				zh: "左侧面板体验升级：会话按最近内容变化排序，浏览会话不再导致列表跳动；新增项目头部（当前项目、运行/错误状态、会话与运行数量）；错误会话保持可见，直到你打开该会话或恢复对话",
				en: "Sidebar overhaul: sessions sort by recent activity without the list jumping around as you browse; a new project header shows the current project, running/error state and session counts; error sessions stay visible until you open them or resume chatting",
				ja: "サイドバーを刷新：セッションは直近の活動順に並び、閲覧してもリストが動きません。プロジェクトヘッダー（現在のプロジェクト、実行中/エラー状態、セッション数）を追加し、エラーセッションは開くか会話を再開するまで表示を維持",
			},
			{
				zh: "修复模型显示异常：会话模型缺失时自动选择可用模型，不再出现「?」图标；子会话默认继承父会话当前使用的模型",
				en: "Fixed model display issues: sessions with a missing model now automatically fall back to an available one (no more “?” icon); sub-sessions inherit the parent's current model by default",
				ja: "モデル表示の不具合を修正：モデル未設定のセッションは利用可能なモデルを自動選択し、「?」アイコンを表示しないように。サブセッションは親セッションのモデルをデフォルトで継承",
			},
			{
				zh: "启动与会话历史恢复大幅提速：打开会话时先展示最近内容，更早的历史按需分页加载，长会话首次打开不再卡顿、不再触发整屏滚动动画",
				en: "Much faster startup and session restore: recent messages appear immediately while older history loads page-by-page on demand — long sessions open without stutter and without full-screen scroll animations",
				ja: "起動とセッション履歴の復元を大幅高速化：開いた直後に直近の内容を表示し、過去の履歴は必要に応じてページ単位で読み込み。長いセッションもカクつきや全画面スクロールアニメーションなしで開きます",
			},
			{
				zh: "面板拖拽与消息渲染性能优化：拖拽右侧面板更跟手、响应更及时；拖动面板时消息区只重排可见内容，长会话不再整体卡顿",
				en: "Smoother panel dragging and message rendering: panels follow the pointer more responsively, and dragging no longer reflows the whole message list in long sessions",
				ja: "パネルのドラッグとメッセージ描画を最適化：パネルがより滑らかに追従し、ドラッグ中もメッセージエリアは表示中の内容だけを再描画するため、長いセッションでもカクつきません",
			},
			{
				zh: "修复多项会话稳定性问题：排队消息在会话重新激活后仍然保留、队列状态显示更准确、会话结束状态同步更可靠、diff 预览兼容更多补丁格式",
				en: "Session stability fixes: queued messages survive session reactivation, queue state display is more accurate, session completion state sync is more reliable, and the diff preview now handles more patch formats",
				ja: "セッション安定性を修正：キューされたメッセージが再アクティブ後も保持され、キュー状態の表示が正確に、セッション終了状態の同期が信頼性アップ、diff プレビューはより多くのパッチ形式に対応",
			},
			{
				zh: "其他修复与优化：共享区文件刷新更及时且样式与文件树统一、文件修改后切换查看不再丢失未保存内容、窄窗口下面板不再溢出、界面细节清理（移除冗余提示、消息区滚动条隐藏）",
				en: "Other fixes and polish: the shared files area refreshes promptly with styling unified to the file tree, unsaved edits are protected when switching files, panels no longer overflow on narrow windows, and UI cleanup (redundant tooltips removed, message-area scrollbar hidden)",
				ja: "その他の修正と改善：共有エリアのファイル更新が即時に反映されスタイルも統一、ファイル切替時に未保存の編集が失われないよう保護、狭いウィンドウでパネルがはみ出さないよう修正、UI を整理（冗長なツールチップ削除、メッセージエリアのスクロールバー非表示）",
			},
		],
	},
	{
		version: "1.8.0",
		date: "2026-08-05",
		items: [
			{
				zh: "新增会话底部 Git 状态栏：自动识别当前项目的仓库与分支，实时显示文件修改状态（+新增行 -删除行），非 Git 项目自动隐藏",
				en: "New Git status bar at the bottom of the chat: auto-detects your project's repository and branch and shows live file-change status (+added lines -deleted lines); hidden automatically for non-Git projects",
				ja: "チャット下部に Git ステータスバーを追加：プロジェクトのリポジトリとブランチを自動検出し、ファイル変更状態（+追加行 -削除行）をリアルタイム表示。Git でないプロジェクトでは自動的に非表示",
			},
			{
				zh: "消息区体验升级：右侧新增垂直刻度条，可快速定位任意用户消息；滚动条静止时自动隐藏、滚动或悬停时显示，更窄更美观",
				en: "Chat area polish: a new vertical tick ruler on the right lets you jump to any user message; the scrollbar now auto-hides when idle and reappears on scroll or hover, slimmer and cleaner",
				ja: "メッセージエリアを改善：右側に縦の目盛りバーを追加し、任意のユーザーメッセージへ素早く移動可能。スクロールバーは静止時に自動で隠れ、スクロール/ホバーで表示、よりスリムに",
			},
			{
				zh: "Agent 运行状态显示升级：3×3 九宫格顺时针动画配合阶段状态（思考中 / 调用工具 / 输出中）与已等待时长，运行过程一目了然",
				en: "Upgraded agent progress display: a 3×3 clockwise scanning animation with the current phase (thinking / running tool / streaming) and elapsed time, so you always know what the agent is doing",
				ja: "エージェントの実行表示を刷新：3×3 グリッドの時計回りアニメーションと現在のフェーズ（思考中/ツール実行中/出力中）、経過時間を表示",
			},
			{
				zh: "新增「显示工具组」开关（设置 → 通用）：关闭后对话中只显示文本与图片，工具调用和思考过程被隐藏，界面更清爽",
				en: "New “Show tool execution” toggle (Settings → General): turn it off to hide tool calls and thinking from the conversation, keeping only text and images",
				ja: "「ツール実行を表示」トグルを追加（設定 → 一般）：オフにすると会話にはテキストと画像のみが表示され、ツール呼び出しや思考プロセスが隠れてすっきり",
			},
			{
				zh: "新增「会话显示模式」设置（通用 → 外观）：支持消息气泡左对齐或左右对齐（用户右侧 / AI 左侧），选择即时生效",
				en: "New “Message alignment” setting (General → Appearance): left-aligned bubbles or left/right split (user right / AI left); changes apply instantly",
				ja: "「メッセージ表示モード」設定を追加（一般 → 外観）：吹き出しを左揃えにするか左右分割（ユーザー右/AI 左）にするかを選択可能、即時反映",
			},
			{
				zh: "会话栏移到窗口顶部，按钮悬停提示统一为 Tooltip；编辑工具卡新增 Proma 同款的 diff 预览，改动前后对比更直观",
				en: "The session bar moved to the top of the window with unified hover tooltips; editing tool cards now show a Proma-style diff preview for clearer before/after comparison",
				ja: "セッションバーをウィンドウ上部に移動し、ボタンのホバー表示を統一。ツールカード編集時に Proma と同じ diff プレビューを表示し、変更前後の比較が分かりやすく",
			},
			{
				zh: "移除 macOS 灵动岛（Look Island）功能：该方案不再维护，升级后不再显示；桌面通知等其他功能不受影响",
				en: "Removed the macOS Look Island feature: it is no longer maintained and disappears after upgrading; desktop notifications and other features are unaffected",
				ja: "macOS の Look Island 機能を削除：今後はメンテナンスされず、アップデート後は表示されません。デスクトップ通知などの他の機能には影響ありません",
			},
			{
				zh: "修复多项问题：Plan 模式切换模型不生效、应用更新后重启偶尔失败、消息区悬停布局膨胀、显示工具组开关关闭不生效等",
				en: "Various fixes: Plan-mode model switching not applying, occasional app-update restart failures, message area layout expanding on hover, the Show tool execution toggle not applying, and more",
				ja: "複数の問題を修正：Plan モードでのモデル切り替えが反映されない、アプリ更新後の再起動が失敗することがある、ホバー時にメッセージ領域が膨張する、「ツール実行を表示」トグルが効かない等",
			},
		],
	},
	{
		version: "1.7.3",
		date: "2026-08-04",
		items: [
			{
				zh: "修复启动后消息区不自动加载最近会话的问题：之前冷启动时可能一直停留在空状态，需要手动点击左侧会话才能看到消息，现在启动后会立即自动打开最近会话",
				en: "Fix the chat area not loading your most recent session after launch: a cold start could leave it stuck on the empty state until you manually clicked a session in the sidebar — now it opens the latest session automatically",
				ja: "起動後にチャットエリアが最新セッションを自動で読み込まない問題を修正：コールドスタート時に空状態のまま止まり、サイドバーのセッションを手動でクリックするまで表示されないことがあったが、起動後すぐに最新セッションを自動で開くように",
			},
		],
	},
	{
		version: "1.7.2",
		date: "2026-08-03",
		items: [
			{
				zh: "修复重启后首屏误显示“欢迎页”、提示重新添加项目的问题（项目数据并未丢失）；优化冷启动速度：不再等待模型目录网络刷新（最长 15 秒），侧边栏项目列表秒出",
				en: "Fix the welcome screen flashing after launch with a prompt to re-add projects (your data was never lost); speed up cold start by not waiting on the model-catalog network refresh (up to 15s) — the project list now appears instantly",
				ja: "再起動後に「ようこそ画面」が一瞬表示されプロジェクトの再追加を求められる問題を修正（データは失われていません）；モデルカタログのネットワーク更新（最大15秒）を待たずに起動を高速化、プロジェクト一覧が即座に表示されるように",
			},
		],
	},
	{
		version: "1.7.1",
		date: "2026-08-03",
		items: [
			{
				zh: "修复正式版灵动岛不显示的问题：打包流程遗漏了原生 helper 编译，现已补上，更新后灵动岛即可正常使用",
				en: "Fix Look Island not showing in the release build: the packaging pipeline missed compiling the native helper; now included so the island works after updating",
				ja: "正式版で Look Island が表示されない問題を修正：パッケージングでネイティブヘルパーのコンパイルが漏れていたため追加、更新後はアイランドが正常に動作",
			},
		],
	},
	{
		version: "1.7.0",
		date: "2026-08-03",
		items: [
			{
				zh: "新增 macOS 灵动岛（Look Island）：在灵动岛区域实时展示 Agent 运行状态与关键事件，设置页可开关（默认关闭）",
				en: "New macOS Look Island: real-time agent status and key events on the Dynamic Island; toggle in Settings (off by default)",
				ja: "macOS の Look Island を追加：ダイナミックアイランドでエージェントの実行状態と重要イベントをリアルタイム表示、設定ページで切り替え可能（初期状態はオフ）",
			},
			{
				zh: "新增桌面系统通知：应用在后台或最小化时，Agent 完成任务、请求你操作或出错都会通知，可在设置中选择通知级别",
				en: "New desktop notifications: when the app is in the background, get notified when the agent finishes a task, needs your action, or hits an error; pick the level in Settings",
				ja: "デスクトップ通知を追加：アプリがバックグラウンドのとき、エージェントのタスク完了・操作要求・エラーを通知、設定で通知レベルを選択可能",
			},
			{
				zh: "开发版与正式版数据目录隔离：开发模式使用独立的 ~/.look-dev，测试数据不再污染正式版",
				en: "Separate data directories for dev and release builds: dev mode now uses ~/.look-dev so test data never pollutes your real data",
				ja: "開発版と正式版のデータディレクトリを分離：開発モードは ~/.look-dev を使用し、テストデータが正式版を汚さないように",
			},
			{
				zh: "侧边栏体验优化：创建子会话时自动展开，修复折叠状态在重启间的竞态",
				en: "Sidebar polish: new subagent sessions expand automatically and collapse state no longer races across restarts",
				ja: "サイドバー改善：サブセッション作成時に自動展開、再起動時の折りたたみ状態の競合を修正",
			},
			{
				zh: "修复运行中的子会话短暂显示为顶层父会话的问题，会话层级即时准确",
				en: "Fix subagent sessions briefly showing as top-level sessions while running; hierarchy now reflects correctly immediately",
				ja: "実行中のサブセッションが一時的にトップレベルとして表示される問題を修正し、階層表示が即時に正しくなるように",
			},
			{
				zh: "重写项目 README，介绍更清晰",
				en: "Rewrite the project README for a clearer introduction",
				ja: "プロジェクト README を書き直し、紹介をより明確に",
			},
		],
	},
	{
		version: "1.6.0",
		date: "2026-08-02",
		items: [
			{
				zh: "新增浏览器自动化工具集：Agent 可打开网页、读取页面快照、截图并执行脚本",
				en: "New browser automation toolset: the agent can open pages, read page snapshots, take screenshots, and run scripts",
				ja: "ブラウザ自動化ツール集を追加：エージェントがページを開き、スナップショットを取得し、スクリーンショットやスクリプト実行が可能に",
			},
			{
				zh: "子会话总指挥模式：长任务按汇报点持续续等，可用 status/cancel 工具随时查看进度或取消",
				en: "Subagent commander mode: long-running tasks keep waiting at checkpoints; use status/cancel tools to view progress or cancel anytime",
				ja: "サブエージェント指揮モード：長時間タスクをチェックポイントで継続待機し、status/cancel ツールで進捗確認やキャンセルが可能に",
			},
			{
				zh: "关于页新增飞书联系卡片，版本记录展示最近 5 个版本并带渐变入场效果",
				en: "About page adds a Feishu contact card and shows the latest 5 versions with a gradient reveal",
				ja: "バージョン情報ページに Feishu 連絡先カードを追加、直近 5 バージョンをグラデーション演出付きで表示",
			},
			{
				zh: "切换会话更丝滑：同项目切换零事件风暴、免闪烁过渡，连点不再错乱",
				en: "Smoother session switching: zero event storms within a project, flicker-free transitions, and rapid-click protection",
				ja: "セッション切替がより滑らかに：同一プロジェクト内でイベント嵐を排除し、ちらつきのない遷移と連打保護を実装",
			},
			{
				zh: "修复工具组展开时页面被拽到空白区的问题，展开后面板就地呈现不再跳动",
				en: "Fix the page being pulled to blank space when expanding tool groups; panels now expand in place",
				ja: "ツールグループ展開時に空白領域へスクロールされる問題を修正し、その場で展開されるように",
			},
			{
				zh: "消息运行时长稳定常驻显示，消息渲染底层重构更稳健",
				en: "Message duration now reliably persists on display; message rendering internals rebuilt for stability",
				ja: "メッセージの実行時間表示を安定化し、レンダリング基盤を再構築して堅牢に",
			},
			{
				zh: "修复启动竞态、队列串行化与凭据容错，升级 pi SDK 0.83，深色主题 chip 恢复轮廓",
				en: "Fix startup race, serialize queue operations with credential tolerance, upgrade pi SDK 0.83, and restore chip outlines in dark theme",
				ja: "起動競合の修正、キュー操作の直列化と認証情報の耐障害性向上、pi SDK 0.83 へ更新、ダークテーマのチップ輪郭を復元",
			},
		],
	},
	{
		version: "1.5.0",
		date: "2026-08-02",
		items: [
			{
				zh: "应用更新体验升级：发现新版本后自动下载，顶部胶囊实时显示进度，下载完成一键重启安装",
				en: "Update UX upgrade: new versions download automatically with a live progress pill in the header; one click restarts to install when ready",
				ja: "アップデート体験を刷新：新バージョンを自動ダウンロードし、ヘッダーのピルで進捗を表示、準備完了後ワンクリックで再起動してインストール",
			},
			{
				zh: "聊天中的工具结果与图片消息支持点击放大预览",
				en: "Tool results and image messages in chat can be clicked to preview enlarged",
				ja: "チャット内のツール結果や画像メッセージをクリックして拡大プレビュー可能に",
			},
			{
				zh: "文件查看器支持图片预览",
				en: "File viewer now previews images",
				ja: "ファイルビューアが画像プレビューに対応",
			},
			{
				zh: "新增 macOS 桌面操作工具集：支持屏幕截图与模拟键鼠操作",
				en: "New macOS desktop automation toolset: screen capture and simulated keyboard/mouse actions",
				ja: "macOS デスクトップ操作ツール集を追加：スクリーンショットとキーボード/マウス操作をシミュレート",
			},
			{
				zh: "输入框快捷工具收敛为 Tool 按钮面板，文件拖拽体验优化",
				en: "Input quick tools consolidated into a Tool button panel; better file drag-and-drop",
				ja: "入力欄のクイックツールを Tool ボタンパネルに整理し、ファイルのドラッグ＆ドロップを改善",
			},
			{
				zh: "空状态问候按时段自动切换，新增深夜档文案",
				en: "Empty-state greetings switch by time of day, with a new late-night message",
				ja: "時間帯に応じて空状態の挨拶を自動切替、深夜向けメッセージを追加",
			},
		],
	},
	{
		version: "1.4.0",
		date: "2026-07-31",
		items: [
			{
				zh: "新增 Plan 模式专属模型选择功能，可在 Plan 模式下独立配置使用的模型",
				en: "Plan mode now has its own model selector — configure a separate model for planning sessions",
				ja: "Plan モード専用のモデル選択機能を追加。Plan モードで使用するモデルを個別に設定可能",
			},
			{
				zh: "子代理修复：解决 pending 泄漏、委托状态异常、错误路径覆盖不全的问题",
				en: "Subagent fixes: resolved pending leaks, delegation state errors, and uncovered error paths",
				ja: "サブエージェント修正：pending リーク、委任状態の異常、エラーパスの不備を解消",
			},
			{
				zh: "修复 Plan 模式下权限许可后交互卡死及跨会话阻塞的问题",
				en: "Fixed interaction hangs after granting permissions in Plan mode and cross-session blocking",
				ja: "Plan モードでの権限許可後の操作不能とセッション間ブロッキングを修正",
			},
			{
				zh: "会话压缩（compaction）重构：与 pi SDK 设计对齐，新增结果捕获与设置界面",
				en: "Session compaction refactored to align with pi SDK design: added result capture and settings UI",
				ja: "セッション圧縮（compaction）をリファクタリング：pi SDK 設計に準拠、結果キャプチャと設定 UI を追加",
			},
			{
				zh: "macOS 窗口控制按钮垂直对齐调整",
				en: "Adjusted macOS traffic-light button vertical alignment",
				ja: "macOS のウィンドウ制御ボタンの垂直配置を調整",
			},
			{
				zh: "侧栏修复：收起时打开文件夹按钮不再隐藏，展开动画改为 grid + translateX 消除闪烁",
				en: "Sidebar fixes: open-folder button no longer hides on collapse, expand animation switched to grid + translateX to eliminate flicker",
				ja: "サイドバー修正：折りたたみ時にフォルダボタンが非表示にならないよう改善、展開アニメーションを grid + translateX に変更しちらつきを解消",
			},
		],
	},
	{
		version: "1.3.12",
		date: "2026-07-27",
		items: [
			{
				zh: "修复应用常驻后台（关闭窗口未退出）时检测不到新版本的问题：现在打开窗口或系统唤醒后会自动补检，更新提示更及时可靠",
				en: "Fixed missed update detection while the app stayed in the background (window closed without quitting): it now re-checks when a window opens or the system wakes, so update prompts arrive reliably",
				ja: "アプリがバックグラウンド常駐（ウィンドウを閉じただけ）の間に新バージョンを検出できない問題を修正：ウィンドウ表示やシステム復帰時に自動で再確認し、更新通知が確実に届くようになりました",
			},
		],
	},
	{
		version: "1.3.11",
		date: "2026-07-27",
		items: [
			{
				zh: "新增 GitHub 和 Google OAuth 登录，支持浏览器窗口 PKCE 安全授权流程",
				en: "New GitHub and Google OAuth login with secure PKCE flow via browser window",
				ja: "GitHub および Google OAuth ログイン追加、ブラウザウィンドウによる安全な PKCE フローに対応",
			},
			{
				zh: "子代理调用卡片：消息流中的子代理工具调用以分组头像卡片展示，点击可查看任务摘要",
				en: "Subagent call cards: subagent tool calls now appear as grouped avatar cards, tap to inspect task brief",
				ja: "サブエージェント呼び出しカード：サブエージェントのツール呼び出しをグループ化されたアバターカードで表示、タップでタスク概要を確認可能",
			},
			{
				zh: "子代理会话统一使用「Agent：标题」命名，标题更清晰可辨识",
				en: 'Subagent sessions now consistently named "Agent: <title>" for better identification',
				ja: "サブエージェントセッションを「Agent：<タイトル>」で統一命名、識別性を向上",
			},
			{
				zh: "聊天中的 /skill:name 指令以标签芯片展示，不再展开完整内容",
				en: "Chat /skill:name commands now render as tag chips instead of expanded content",
				ja: "チャット内の /skill:name コマンドをタグチップで表示、全文展開しないように改善",
			},
			{
				zh: "多项修复：skill 菜单去重防冲突、段落渲染兼容外部图片、OAuth 报错优化、代码格式化修正",
				en: "Fixes: skill menu deduplication, paragraph rendering for external images, improved OAuth error messages, and code formatting",
				ja: "複数の修正：スキルメニュー重複排除、外部画像対応の段落レンダリング、OAuth エラー表示改善、コード整形修正",
			},
		],
	},
	{
		version: "1.3.10",
		date: "2026-07-26",
		items: [
			{
				zh: "消息队列修复：忙碌时 Enter 为打断式引导，Ctrl+Enter 为排队追加；每条排队消息可撤回或立即插入",
				en: "Message queue fix: Enter while busy sends a steering interrupt, Ctrl+Enter queues a follow-up; each queued message can be recalled or inserted immediately",
				ja: "メッセージキュー修正：ビジー中は Enter で割り込み誘導、Ctrl+Enter でフォローアップキュー；各キューイングメッセージは撤回または即時挿入可能",
			},
		],
	},
	{
		version: "1.3.9",
		date: "2026-07-26",
		items: [
			{
				zh: "修复自动更新：取消自动重启后界面状态与实际行为保持一致",
				en: "Auto-update fix: cancelling auto-restart now stays in sync with actual behavior",
				ja: "自動更新の修正：自動再起動のキャンセル後、表示と実際の動作が一致するように",
			},
			{
				zh: "修复窗口已关闭时更新下载完成会无预警自动重启的问题",
				en: "Fixed the app auto-restarting without warning when an update finishes while the window is closed",
				ja: "ウィンドウを閉じた状態で更新が完了すると予告なく自動再起動する問題を修正",
			},
		],
	},
	{
		version: "1.3.8",
		date: "2026-07-26",
		items: [
			{
				zh: "「关于」页重新设计：新增版本记录，点击可展开每版更新内容",
				en: "Redesigned About page with release notes — tap a version to expand its changes",
				ja: "「About」ページを刷新：リリースノートを追加、バージョンをタップで変更内容を展開",
			},
			{
				zh: "更新下载进度改为进度条展示",
				en: "Update download progress now shows a progress bar",
				ja: "ダウンロード進捗をプログレスバーで表示",
			},
			{
				zh: "权限弹窗选择「本次会话始终允许」后，输入框权限指示同步切换",
				en: 'Choosing "Always allow this session" now updates the permission indicator',
				ja: "「このセッションでは常に許可」選択後、権限インジケーターが連動",
			},
			{
				zh: "个人信息页显示完整登录邮箱",
				en: "Profile page now shows the full login email",
				ja: "プロフィールページにログインメールを全文表示",
			},
		],
	},
	{
		version: "1.3.7",
		date: "2026-07-26",
		items: [
			{
				zh: "更新下载完成后 5 秒自动重启安装，可一键取消",
				en: "Updates now restart and install automatically 5s after download — cancellable",
				ja: "ダウンロード完了後5秒で自動的に再起動・インストール（キャンセル可）",
			},
		],
	},
	{
		version: "1.3.6",
		date: "2026-07-26",
		items: [
			{
				zh: "新增应用内自动更新：发现新版本可一键下载并重启安装",
				en: "In-app auto-update: download and restart to install with one click",
				ja: "アプリ内自動更新：ワンクリックでダウンロード・再起動インストール",
			},
			{
				zh: "修复设置弹窗位置偏移的问题",
				en: "Fixed the Settings dialog being off-center",
				ja: "設定ダイアログの位置ずれを修正",
			},
		],
	},
	{
		version: "1.3.5",
		date: "2026-07-26",
		items: [
			{
				zh: "修复构建与 CI 发布流程问题（无功能变更）",
				en: "Build and CI release pipeline fixes (no functional changes)",
				ja: "ビルドと CI リリースフローの修正（機能変更なし）",
			},
		],
	},
	{
		version: "1.3.4",
		date: "2026-07-25",
		items: [
			{
				zh: "首个经过 Apple 签名与公证的公开版本",
				en: "First public release, signed and notarized by Apple",
				ja: "Apple 署名・公証済みの初公開バージョン",
			},
		],
	},
];
