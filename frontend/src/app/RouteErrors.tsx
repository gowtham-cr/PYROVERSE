import { Link, useRouteError } from "react-router";

const LINK = "text-accent-2 hover:underline";

export function NotFoundPage() {
  return (
    <section className="max-w-xl py-10">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="mt-3 text-[13px] text-text-secondary">
        No module has this address. Choose one from the navigation, or go to the{" "}
        <Link to="/" className={LINK}>
          dashboard
        </Link>
        .
      </p>
    </section>
  );
}

/** Shown in place of a page that failed to load or render. The message is the real error, not a generic one. */
export function RouteErrorPage() {
  const error = useRouteError();
  return (
    <section role="alert" className="max-w-xl py-10">
      <h1 className="text-2xl font-semibold">This page could not be shown</h1>
      <p className="num mt-3 text-[12px] break-words text-error">{error instanceof Error ? error.message : String(error)}</p>
      <p className="mt-3 text-[13px] text-text-secondary">
        Saved runs are not affected.{" "}
        <button type="button" className={LINK} onClick={() => window.location.reload()}>
          Reload the page
        </button>{" "}
        or open another module.
      </p>
    </section>
  );
}
