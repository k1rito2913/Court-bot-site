import { redirect } from "next/navigation";
import DocumentWorkbench from "@/components/doc/DocumentWorkbench";

export default async function ActPage(props: { searchParams: Promise<{ documentId?: string }> }) {
  const searchParams = await props.searchParams;
  if (!searchParams?.documentId) redirect("/docflow");
  return <DocumentWorkbench mode="act" documentId={searchParams.documentId} />;
}
