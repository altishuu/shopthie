import Link from "next/link";

type Ancestor = { href: string; label: string };

export function CatalogBreadcrumbs({
  ancestors = [],
  current,
}: {
  ancestors?: Ancestor[];
  current: string;
}) {
  return (
    <nav aria-label="Breadcrumb" className="catalog-breadcrumbs">
      <ol role="list">
        {[{ href: "/", label: "Home" }, ...ancestors].map(({ href, label }) => (
          <li key={href}>
            <Link href={href}>{label}</Link>
          </li>
        ))}
        <li aria-current="page">{current}</li>
      </ol>
    </nav>
  );
}
