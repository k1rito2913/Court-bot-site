import DocumentWorkbench from "@/components/doc/DocumentWorkbench";

export default async function TemplatePage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  return <DocumentWorkbench mode="template" templateId={params.id} />;
}
