import { SERVICE_BRAND, SERVICE_URL } from "./service-brand";

export default function ServiceBrandLink() {
  return (
    <a
      className="service-brand-link"
      href={SERVICE_URL}
      target="_blank"
      rel="noopener noreferrer"
      title="访问云创算力（在新标签页打开）"
    >
      {SERVICE_BRAND}
    </a>
  );
}
