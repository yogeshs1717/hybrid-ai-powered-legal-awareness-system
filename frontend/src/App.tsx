import { lazy, Suspense } from "react";
import { Routes, Route } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RootLayout } from "@/components/layout/RootLayout";
import { LandingPage } from "@/pages/LandingPage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { Translation } from "@/components/Translation";

// Analyzer and How-it-works are route-split so the landing bundle stays light.
const AnalyzePage = lazy(() =>
  import("@/pages/AnalyzePage").then((m) => ({ default: m.AnalyzePage })),
);
const HowItWorksPage = lazy(() =>
  import("@/pages/HowItWorksPage").then((m) => ({ default: m.HowItWorksPage })),
);

const PageLoader = (
  <div className="container max-w-3xl py-16 space-y-4 animate-pulse" aria-busy="true">
    <div className="h-8 w-48 mx-auto rounded bg-muted" />
    <div className="h-48 w-full rounded-xl bg-muted/70" />
  </div>
);

export default function App() {
  return (
    <TooltipProvider delayDuration={200}>
      <Translation />
      <Routes>
        <Route element={<RootLayout />}>
          <Route index element={<LandingPage />} />
          <Route
            path="analyze"
            element={
              <Suspense fallback={PageLoader}>
                <AnalyzePage />
              </Suspense>
            }
          />
          <Route
            path="how-it-works"
            element={
              <Suspense fallback={PageLoader}>
                <HowItWorksPage />
              </Suspense>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </TooltipProvider>
  );
}
