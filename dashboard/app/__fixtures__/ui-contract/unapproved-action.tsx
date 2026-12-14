import RouteLink from "next/link";

export function UnapprovedActionFixture() {
  return <RouteLink href="/save" className="primary-action">Save</RouteLink>;
}
