//! 從標準輸入讀 Markdown，把核心轉出的 HTML 片段印到標準輸出。
//!
//!     cargo run -p marklight-core --example render -- --inline-math < 文件.md
//!
//! 介面的端對端測試用它取得真正的核心輸出。

use std::io::Read;

use marklight_core::{render_html, SyntaxOptions};

fn main() {
    let mut syntax = SyntaxOptions::default();
    for arg in std::env::args().skip(1) {
        match arg.as_str() {
            "--inline-math" => syntax.inline_math = true,
            "--math-code" => syntax.math_code = true,
            "--highlight" => syntax.highlight = true,
            "--alerts" => syntax.alerts = true,
            "--subscript" => syntax.subscript = true,
            "--superscript" => syntax.superscript = true,
            other => {
                eprintln!("不認得的參數：{other}");
                std::process::exit(2);
            }
        }
    }
    let mut markdown = String::new();
    std::io::stdin()
        .read_to_string(&mut markdown)
        .expect("無法讀取標準輸入");
    print!("{}", render_html(&markdown, &syntax));
}
