import Image from "next/image";
import Link from "next/link";
import { useLanguage } from "./language-provider";

export type PostAuthor = { post_id: number; is_guest: boolean; profile_id: string | null; nickname: string | null; avatar_jpeg?: string | null; is_following?: boolean };

export function PersonSilhouette({ size }: { size: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <circle cx="12" cy="7" r="4" />
    <path d="M4 21v-2a8 8 0 0 1 16 0v2z" />
  </svg>;
}

export function PostAuthorLabel({ author }: { author: PostAuthor }) {
  const { t } = useLanguage();
  if (author.is_guest) return <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-600">
    <span className="grid size-7 place-items-center rounded-full bg-brand-soft text-brand"><PersonSilhouette size={16} /></span>
    {t("匿名ユーザー")}
  </p>;
  if (!author.profile_id) return null;
  return <Link className="mt-1 inline-flex min-h-11 max-w-full flex-wrap items-center gap-2 text-sm text-brand no-underline"
    href={"/profile/" + author.profile_id}>
    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-soft">
      {author.avatar_jpeg
        ? <Image src={author.avatar_jpeg} width={32} height={32} alt="" unoptimized className="size-8 rounded-full object-cover" />
        : <PersonSilhouette size={19} />}
    </span>
    <span className="wrap-anywhere">{author.nickname || t("SNOW VIKING会員")}</span>
    {author.is_following && <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent">{t("フォロー中")}</span>}
  </Link>;
}
