import { notFound } from "next/navigation";

// The catalog slot matches any path; it must not make an unmatched page valid.
export default function UnmatchedPage() {
  notFound();
}
