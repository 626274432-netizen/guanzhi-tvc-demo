import { notFound } from "next/navigation";
import DemoWelcome from "../../features/DemoWelcome";
export default function DemoPage() {
  if (process.env.TVC_DEMO !== "1") notFound();
  return <DemoWelcome />;
}
