import { notFound, redirect } from "next/navigation";
import AdminWorkspace from "../../../../features/AdminWorkspace";
export default async function Page({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  if (section === "pricing") redirect("/junbujian/memberships");
  if (
    ![
      "users",
      "memberships",
      "usage",
      "watermark",
      "audit",
      "tasks",
      "posters",
      "reports",
    ].includes(section)
  )
    notFound();
  return <AdminWorkspace section={section} />;
}
