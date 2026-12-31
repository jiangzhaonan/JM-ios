# 硕英 · iPhone 13 原生 App（Xcode 工程）

这是把「硕英」转换为 **可在 iPhone 13 上安装的 iOS App** 的工程。它不是在 Safari 中打开的网页，而是一个真正的 iOS 应用目标：有独立的 App 图标、启动页、Bundle ID，词库与界面全部打包在 App 内，首次启动后不依赖任何网络。

> **技术形态说明**：工程采用 **SwiftUI + WKWebView 原生外壳**。原生部分负责应用生命周期、本地资源安全读取、状态持久化；界面与记忆算法沿用已经验证过的离线网页资源。这样能保证原生 App 与你看到的界面、5,723 条词库和处理逻辑一致。它不是用 SwiftUI 重写的纯原生界面；如果目标是上架 App Store，审核可能对网页封装形态有额外要求，届时需要改为纯原生界面。

## 规格

| 项目 | 值 |
| --- | --- |
| App 名称 | 硕英 |
| 目标设备 | iPhone（`TARGETED_DEVICE_FAMILY = 1`），针对 iPhone 13 优化 |
| 最低系统 | iOS 15.0（iPhone 13 出厂系统为 iOS 15） |
| 方向 | 仅竖屏 |
| 版本 | 1.0.0 (1) |
| Bundle ID | `com.shuoying.vocab`（签名时可改成你自己的唯一 ID） |
| 词库 | 内置 5,723 词条 / 7,158 条释义，离线可用 |
| 联网 | 不需要；没有第三方请求、账号或统计 |
| 权限 | 不需要相册、麦克风、通知等权限 |

## 已做哪些原生适配

- **本地资源处理器**：`WebAssets` 文件夹以 Xcode folder reference 方式内置；`BundleSchemeHandler` 通过自定义 scheme `shuoying://localhost/` 安全提供 `index.html`、JS、CSS、词库与图标。只允许读取 `WebAssets` 目录内的文件，阻止路径穿越。
- **为什么不用 `file://`**：`file://` 页面在 WKWebView 中通常无法 `fetch()` 本地 `vocab.json`，因此采用带稳定 origin 的自定义 scheme。
- **原生进度持久化**：WebView 每次保存学习状态时，通过 `WKScriptMessageHandler` 把 JSON 快照写入 `UserDefaults`；下次启动/重载时，在 `documentStart` 注入最新快照。即使自定义 scheme 下 WebView 的 `localStorage` 不可靠，学习进度也不会丢。
- **注入式原生标记**：页面加载前设置 `window.__SHUOYING_NATIVE__ = true`，网页代码据此隐藏「添加到主屏幕」提示，并跳过 Service Worker 注册（原生 App 不需要 PWA 缓存）。
- **安全的导航策略**：只允许 `shuoying` 本地 scheme，其他链接一律不打开。
- **外观**：浅色模式、深色状态栏文字；AppIcon 由同一套 1024px 图标生成 20/29/40/60 pt 各倍率图标。
- **安全区**：WebView 放在 SwiftUI 安全区内，刘海与底部 Home Indicator 区域用米白背景填充；网页内部布局不变。

## 安装到 iPhone 13 的两条路线

### 路线 A：没有 Mac（Windows + GitHub Actions + Sideloadly）

这是没有 Mac 时可行的免费自用方案。**需要你自己完成 Apple ID 登录；不要把 Apple ID 或验证码发给任何人（包括 AI）。**

#### 1. 让 GitHub 在云端构建未签名 IPA

1. 注册/登录 [GitHub](https://github.com)，点右上角 **+ → New repository**，新建一个仓库（例如 `shuoying-ios`，Public 或 Private 均可）。
2. 在仓库页面选择 **Add file → Upload files**。把本目录 `ios/` **里面的内容**（不是 `ios` 这个文件夹本身）全部上传到仓库根目录，确保根目录能看到：
   - `Shuoying.xcodeproj/`
   - `Shuoying/`
   - `.github/workflows/build-ipa.yml`
   - `README.md`、`.gitignore` 等
3. 若网页上传漏掉了 `.github` 文件夹：在仓库点 **Add file → Create new file**，文件名填写 `.github/workflows/build-ipa.yml`，把本目录 `github-actions-build-ipa.yml` 的内容全部粘贴进去，提交即可。
4. 打开仓库的 **Actions** 标签页，左侧选择 **Build unsigned iPhone IPA**，右侧点 **Run workflow**，再点绿色的 **Run workflow** 开始。
5. 等待约 1–3 分钟，进入这次运行记录，在页面底部 **Artifacts** 下载 `Shuoying-unsigned-ipa`（一个 zip）。解压后得到 `Shuoying-unsigned.ipa`。

> 这个 IPA 只有构建产物，尚未用 Apple 开发者证书签名，所以不能直接拖进 iPhone。下一步用你自己的 Apple ID 在本机签名。

#### 2. 在 Windows 上用 Sideloadly 签名并安装

1. 在 Windows 电脑安装 [Sideloadly](https://sideloadly.io/)。
2. 用数据线把 iPhone 13 连接到电脑；解锁手机，在「信任此电脑」弹窗中点 **信任**。
3. 打开 Sideloadly，把 `Shuoying-unsigned.ipa` 拖入 **IPA** 栏。
4. **Apple ID** 栏填写你自己的 Apple ID。Sideloadly 会向 Apple 请求临时签名；密码/验证码只在你本机与 Apple 之间使用。
5. 点 **Start**。首次使用免费 Apple ID 时可能需要按提示完成双重验证；Sideloadly 可能安装一个本机辅助服务，按其提示操作并输入 Windows 管理员密码。
6. 安装完成后，在 iPhone 上打开 **设置 → 隐私与安全性 → 开发者模式**（iOS 16 及以上），开启并重启手机；如果看不到此菜单，先连接电脑并打开一次 Sideloadly 重试。
7. 重启后若提示「未受信任的开发者」，进入 **设置 → 通用 → VPN 与设备管理 → 开发者 App → 你的 Apple ID → 信任**。
8. 回到主屏幕打开 **硕英**。首次打开加载一次后即为离线可用。

**免费 Apple ID 的限制**：签名有效期为 **7 天**，到期后 App 会打不开，需要把同一个未签名 IPA 再用 Sideloadly 重签一次。可以安装 AltStore/AltServer 做自动续签；也可以购买 Apple Developer Program（99 美元/年）用 Xcode 获得 1 年有效期的自用安装，或通过 TestFlight 分发。任何免费签名都会过期，这是 Apple 的平台限制，不是 App 的 Bug。

### 路线 B：有 Mac / 已有 Xcode（更直接，可长期调试）

1. 在 macOS 上安装 **Xcode 15 或更新版本**（macOS 15 的 GitHub Actions runner 自带 Xcode 16，工程格式向后兼容 Xcode 14+）。
2. 打开 `Shuoying.xcodeproj`。
3. 选择项目 `Shuoying` → Target `Shuoying` → **Signing & Capabilities**：
   - 勾选 **Automatically manage signing**；
   - **Team** 选择你的 Apple ID 个人团队或付费团队；
   - 若提示 Bundle ID 不可用，把 `com.shuoying.vocab` 改成 `com.你的名字.shuoying` 等唯一 ID。
4. 用数据线连接 iPhone 13；解锁并信任 Mac；在 Xcode 顶部设备栏选择你的 iPhone。
5. iPhone 13 上打开 **开发者模式**（iOS 16+）。
6. 按 **⌘R** 运行。首次运行会安装到手机并自动启动（应用显示名：硕英）。

直接使用 Xcode 不需要路线 A 的 Sideloadly；免费个人团队签名的 7 天有效期限制同样存在。

## 已完成的验证与尚未完成的步骤

**已在本机（Windows）验证：**

- Xcode 工程文件可以被 `pbxproj` 解析器读取，目标 `Shuoying`（`com.apple.product-type.application`）与 3 个 Swift 源文件、资源目录都正确引用；
- 共享 scheme 的 XML 合法；GitHub Actions workflow 的 YAML 合法；
- 3 个 Swift 源文件通过 `tree-sitter-swift` 语法解析，无语法错误节点；
- AppIcon 的 8 个图标文件与 `Contents.json` 完整，尺寸正确；
- `ios/Shuoying/WebAssets` 与网页版 5,723 词条数据逐字节一致（13 个内置文件）；
- **原生桥接模拟 15/15 通过**：原生模式下不显示安装提示、不注册 Service Worker；每次评分向原生发送状态快照；全新上下文（`localStorage` 为空）只凭注入快照即可恢复学习进度并继续下一词（报告见 [docs/native-bridge-report.json](docs/native-bridge-report.json)）；
- PWA 回归测试仍为 **60/60 通过**（报告见 [docs/pwa-regression-report.json](docs/pwa-regression-report.json)）。

**本次环境无法完成、需要在你或云端 Mac 上完成的步骤：**

- 由于当前是 Windows，没有 Xcode、iOS SDK、Apple 签名证书，**我无法在本机真正编译 `.app`、生成已签名 `.ipa`，也无法在实体 iPhone 13 上安装测试**；
- 路线 A 的 GitHub Actions 构建与路线 B 的 Xcode 编译/Signing 是首次真实编译环境。若出现编译或签名错误，把日志/截图发来即可继续修正；
- 首次真实安装后建议实际测试：切后台再回来、杀进程重开、重启手机后的学习进度是否保留（原生 `UserDefaults` 快照与 WebView 双保险）。

## 文件结构

```text
ios/
├── Shuoying.xcodeproj/
│   ├── project.pbxproj
│   └── xcshareddata/xcschemes/Shuoying.xcscheme
├── Shuoying/
│   ├── ShuoyingApp.swift             # @main App
│   ├── WebView.swift                 # SwiftUI + WKWebView + 状态桥接
│   ├── WebAssetSchemeHandler.swift   # 安全读取内置 WebAssets
│   ├── Assets.xcassets/              # AppIcon、AccentColor
│   └── WebAssets/                    # 内置的离线页面、脚本、词库（13 个文件）
├── .github/workflows/build-ipa.yml   # GitHub Actions：macOS 上构建未签名 IPA
├── github-actions-build-ipa.yml      # 同一份 workflow 的方便复制版
├── .gitignore
└── README.md
```

## 更新 App 内容

词库或界面更新发生在 `shuoying/` 后，在仓库根目录运行：

```powershell
python tools/build_ios_project.py
```

该脚本会重新同步 `WebAssets`、重建图标资产与 Xcode 工程文件（Swift 源文件不会被覆盖），然后重新构建/签名安装即可。网页版的 `CACHE_VERSION` 与本 App 无关，原生 App 每次安装新版本都会替换内置资源。

## 如果你其实只想「像 App 一样用」

已有的 PWA 仍然可以直接在 iPhone 13 Safari 中「添加到主屏幕」使用，无需签名、不会 7 天过期。原生路线适合希望拥有独立安装包、离线本地数据和真正主屏幕应用体验的场景；两条路线使用同一份词库与同一套记忆算法。
