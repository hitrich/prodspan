import { lazy, Suspense } from "react";

// The same lazy routes run entirely in Chromium. Some loaders select a named
// component and others return a module with a default export.
export default function dynamic(load, { loading: Loading } = {}) {
  const Page = lazy(async () => {
    const result = await load();
    return { default: result.default ?? result };
  });
  return function DesktopRoute(props) {
    return (
      <Suspense fallback={Loading ? <Loading /> : null}>
        <Page {...props} />
      </Suspense>
    );
  };
}
