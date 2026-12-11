import { redirect } from "next/navigation";
// Compatibility only: the retired advisor has no UI or model endpoints.
export default function Page() {
  redirect("/studio");
}
