import Workspace from "../../workspace";
import { redirect } from "next/navigation";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!(await params).slug?.length) {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(await searchParams))
      for (const v of [value].flat()) if (v) search.append(key, v);
    redirect("/overview" + (search.size ? "?" + search : ""));
  }
  return <Workspace />;
}
