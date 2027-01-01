import DocumentWorkbench from "@/components/doc/DocumentWorkbench";

export default async function ActPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  return <DocumentWorkbench mode="act" documentId={params.id} />;
}
