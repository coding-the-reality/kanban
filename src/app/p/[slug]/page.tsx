import { redirect } from "next/navigation";

export default async function ProjectHome({ params }: PageProps<"/p/[slug]">) {
  const { slug } = await params;
  redirect(`/p/${slug}/board`);
}
