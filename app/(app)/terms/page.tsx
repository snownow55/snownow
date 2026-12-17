import { requestLocale } from "@/lib/i18n/request-locale";
import { translate } from "@/lib/i18n/messages";
import { Message } from "@/components/language-provider";
import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, LegalSection } from "@/components/legal-page";
import { CONTACT_EMAIL } from "@/lib/account-deletion";

export async function generateMetadata(): Promise<Metadata> {
  return { title: translate(await requestLocale(), "利用規約 | SNOW VIKING") };
}

export default function TermsPage() {
  return <LegalPage title="利用規約" updatedAt="2026年12月17日">
    <p><Message text="この利用規約は、個人運営のサービス「SNOW VIKING」（以下「本サービス」）の利用条件を定めます。本サービスを利用する際は、本規約をご確認ください。" /></p>
    <LegalSection title="投稿の安全性と運営対応"><p><Message text="暴言、嫌がらせ、違法・危険な内容、他人の個人情報、迷惑広告の投稿は禁止します。投稿詳細から通報・投稿者のブロックができ、設定画面でブロックを解除できます。運営は通報を確認し、必要に応じて投稿の非表示・投稿停止を行います。自動フィルターはすべての不適切な内容を検知するものではありません。緊急の場合はお問い合わせ窓口へご連絡ください。" /></p></LegalSection>
    <LegalSection title="1. サービスの内容と利用料金">
      <p><Message text="本サービスは、スキー場の現地コンディションを利用者同士で共有し、取得できた公式情報を出典とともに案内するアプリです。現在は先行無料公開中で、閲覧・投稿・登録エリア設定を無料で利用できます。月額課金や投稿報酬チケットは提供していません。有料機能を導入する場合は、条件と料金を事前に案内し、利用者の同意なく課金しません。" /></p>
    </LegalSection>
    <LegalSection title="2. アカウントと投稿">
      <p><Message text="閲覧にログインは不要です。匿名投稿を利用できる場合は、会員登録なしで投稿できます。不正利用防止のため、匿名の利用者IDを発行し、認証を求めることがあります。会員として投稿する場合はメール確認済みのアカウントでログインしてください。認証情報は本人が管理し、他人への貸与やなりすましをしないでください。匿名・会員を問わず、投稿は全スキー場共通で60分に1回までです。本人は自分の投稿を編集・削除できますが、編集・削除で投稿制限はリセットされません。匿名投稿時の認証状態を失うと、本人確認ができず、投稿の編集・削除ができなくなる場合があります。" /></p>
      <p className="mt-3"><Message text="投稿したコンディション、コメント、投稿日時などは他の利用者に公開されます。投稿の著作権は投稿者に帰属します。投稿者は、サービスの提供・表示・保守に必要な範囲で、投稿内容を保存・表示・形式変換することを運営者に許諾するものとします。" /></p>
    </LegalSection>
    <LegalSection title="3. 禁止事項と不適切な投稿への対応">
      <p><Message text="虚偽・誤認を招く投稿、誹謗中傷、差別、第三者の個人情報や著作物の無断掲載、権利侵害、迷惑行為、不正アクセス、サービス運営の妨害を禁止します。違反や安全上の問題があると判断した場合、運営者は必要な範囲で投稿の削除や利用制限などの対応を行うことがあります。不適切な投稿は、対象のスキー場・投稿日時・内容を添えてお問い合わせください。" /></p>
    </LegalSection>
    <LegalSection title="4. 情報の性質と安全上の注意">
      <p><Message text="ユーザー投稿は個人の観測・感想であり、正確性、完全性、最新性を保証しません。朝の公式情報にも未発表・欠測・取得失敗・更新の遅れがあり、未取得を0として扱いません。出典や発表・観測時点をご確認ください。本サービスは各スキー場の公式サービスではなく、掲載は提携や公認を意味しません。" /></p>
      <p className="mt-3"><Message text="営業状況、コース規制、天候や安全情報は、各施設の最新の公式案内と現地の指示を優先してください。本サービスの情報だけで滑走や移動の安全を判断しないでください。" /></p>
    </LegalSection>
    <LegalSection title="5. 投稿の表示期間と退会">
      <p><Message text="リアルタイム投稿の一覧・詳細には日本時間の当日分を表示します。0時の表示リセットはデータ削除ではなく、過去の投稿はDBに保存されます。本人による削除、退会、または運営上必要な対応で削除される場合があります。" /></p>
      <p className="mt-3"><Link href="/account/delete" className="underline text-brand"><Message text="アカウント削除画面" /></Link><Message text="で現在のパスワードによる再認証と最終確認を行うと、認証アカウント、本人の過去分を含む投稿、登録エリア、投稿制限履歴を削除します。削除は取り消せません。バックアップ・外部サービスのログは即時一括削除されるものではありません。詳細は" /><Link href="/privacy" className="underline text-brand"><Message text="プライバシーポリシー" /></Link><Message text="をご確認ください。" /></p>
    </LegalSection>
    <LegalSection title="6. 変更・停止と責任の範囲">
      <p><Message text="保守、障害、外部サービスの停止などにより、本サービスを変更・中断・終了する場合があります。重要な変更は可能な限り事前に案内します。情報の利用やサービス停止に伴う損害について、運営者は法令上認められる範囲で責任を負わないものとします。ただし、運営者の故意・重過失による場合や、消費者契約法その他の法令により免責が認められない場合はこの限りではありません。" /></p>
      <p className="mt-3"><Message text="本規約の変更が必要な場合は、法令に従って変更内容・効力発生日を本サービス上で案内します。本規約には日本法を適用します。" /></p>
    </LegalSection>
    <LegalSection title="7. 運営・お問い合わせ">
      <p><Message text="運営：SNOW VIKING運営（個人運営）" /></p>
      <p><Message text="連絡先：" /><a href={`mailto:${CONTACT_EMAIL}`} className="break-all underline text-brand">{CONTACT_EMAIL}</a></p>
    </LegalSection>
  </LegalPage>;
}
