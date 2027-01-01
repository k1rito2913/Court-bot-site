import DocumentWorkbench from "@/components/doc/DocumentWorkbench";

export default async function BookmarkPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  return <DocumentWorkbench mode="bookmark" bookmarkId={params.id} />;
}
