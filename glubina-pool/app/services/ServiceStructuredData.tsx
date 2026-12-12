import { serializeJsonLd } from "../lib/json-ld";
import { businessId, serviceArea, serviceAreaText } from "../lib/service-area";

export default function ServiceStructuredData({ name, description, url }: {
  name: string;
  description: string;
  url: string;
}) {
  const service = {
    "@context": "https://schema.org",
    "@type": "Service",
    "@id": `${url}#service`,
    name,
    serviceType: name,
    url,
    description: `${description} ${serviceAreaText}.`,
    provider: { "@id": businessId },
    areaServed: serviceArea,
  };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(service) }}
    />
  );
}
