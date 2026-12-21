//! Marklight 核心函式庫。
//!
//! 與介面無關的邏輯都放在這裡，方便單獨測試：
//! - [`document`]：讀寫 Markdown 檔，保留原本的換行符號與 BOM
//! - [`drafts`]：當機復原用的草稿
//! - [`files`]：列出資料夾內容，供檔案樹使用
//! - [`images`]：把貼上或拖入的圖片存到文件旁的資料夾
//! - [`render`]：Markdown 轉 HTML（GFM 加上 Typora 文件列出的擴充語法）
//! - [`search`]：在資料夾裡跨檔案搜尋
//! - [`sanitize`]：原始 HTML 的白名單消毒
//! - [`pandoc`]：呼叫使用者安裝的 Pandoc，匯出成 Word 等格式
//! - [`outline`]：擷取標題大綱
//! - [`stats`]：字數統計（支援中日韓文字）

pub mod document;
pub mod drafts;
pub mod files;
pub mod images;
pub mod outline;
pub mod pandoc;
pub mod render;
pub mod sanitize;
pub mod search;
pub mod stats;
pub mod themes;
pub mod windows;

pub use document::{Document, DocumentError, LineEnding};
pub use drafts::Draft;
pub use files::{list_directory, Entry};
pub use outline::{outline, Heading};
pub use render::{render_html, SyntaxOptions};
pub use stats::{word_count, WordCount};
