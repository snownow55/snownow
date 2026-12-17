import { useLanguage } from "@/components/language-provider";

// Strings used only by the native authentication and navigation adapters.
const native: Record<string, [string, string, string]> = {
  "ページが見つかりません。": [
    "Page not found.",
    "找不到该页面。",
    "找不到此頁面。",
  ],
  "外部リンクを開けませんでした。": [
    "Could not open the external link.",
    "无法打开外部链接。",
    "無法開啟外部連結。",
  ],
  "メールアプリを開けませんでした。": [
    "Could not open the mail app.",
    "无法打开邮件应用。",
    "無法開啟郵件 App。",
  ],
  "認証リンクを確認できませんでした。メールを再発行してください。": [
    "Could not verify this link. Request a new email.",
    "无法验证此链接。请重新获取邮件。",
    "無法驗證此連結。請重新索取郵件。",
  ],
  本人確認: ["Verify you are human", "进行人机验证", "進行真人驗證"],
  本人確認済み: ["Verification complete", "验证已完成", "驗證已完成"],
  "本人確認を完了できませんでした。もう一度お試しください。": [
    "Verification was not completed. Please try again.",
    "验证未完成，请重试。",
    "驗證未完成，請重試。",
  ],
  "8文字以上のパスワードと確認入力を一致させてください。": [
    "Enter the same password of at least 8 characters twice.",
    "两次输入的密码必须相同，且至少为8个字符。",
    "兩次輸入的密碼必須相同，且至少為8個字元。",
  ],
  "登録可能な場合、確認メールを送信しました。この端末でリンクを開いてください。":
    [
      "If you can register, we sent a verification email. Open the link on this device.",
      "如果可以注册，我们已发送验证邮件。请在此设备上打开链接。",
      "若可註冊，我們已寄出驗證信。請在此裝置上開啟連結。",
    ],
  "登録済みの場合、再設定メールを送信しました。この端末でリンクを開いてください。":
    [
      "If registered, you will receive a reset email. Open the link on this device.",
      "如果已注册，我们已发送重置密码邮件。请在此设备上打开链接。",
      "若已註冊，我們已寄出密碼重設信。請在此裝置上開啟連結。",
    ],
  "認証できませんでした。入力・メール確認状態・接続設定をご確認ください。": [
    "Authentication failed. Check your details, email verification and connection.",
    "验证失败。请检查输入内容、邮箱验证状态和网络连接。",
    "驗證失敗。請檢查輸入內容、信箱驗證狀態和網路連線。",
  ],
  "利用規約に同意し、プライバシーポリシーを確認しました。不適切な投稿・嫌がらせは禁止されています。":
    [
      "I agree to the Terms of Service and have read the Privacy Policy. Inappropriate posts and harassment are prohibited.",
      "我同意使用条款并已阅读隐私政策。禁止发布不当内容或骚扰他人。",
      "我同意使用條款並已閱讀隱私政策。禁止發布不當內容或騷擾他人。",
    ],
};
export function useNativeText() {
  const { locale, t } = useLanguage();
  return (source: string) =>
    locale !== "ja" && Object.hasOwn(native, source)
      ? native[source][{ en: 0, "zh-Hans": 1, "zh-Hant": 2 }[locale]]
      : t(source);
}
