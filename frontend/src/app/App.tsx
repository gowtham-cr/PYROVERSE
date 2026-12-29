import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { createBrowserRouter, RouterProvider } from "react-router";
import { AiPage } from "../features/ai/AiPage";
import { AnalyticsPage } from "../features/analytics/AnalyticsPage";
import { RoleSelectPage } from "../features/auth/RoleSelectPage";
import { BiomassPage } from "../features/biomass/BiomassPage";
import { DashboardPage } from "../features/dashboard/DashboardPage";
import { CalculationsPage } from "../features/calc/CalculationsPage";
import { GasificationPage } from "../features/gasification/GasificationPage";
import { HistoryPage } from "../features/history/HistoryPage";
import { ProcessPage } from "../features/process/ProcessPage";
import { PyrolysisPage } from "../features/pyrolysis/PyrolysisPage";
import { ReportsPage } from "../features/reports/ReportsPage";
import { ResearchPage } from "../features/research/ResearchPage";
import { ScenariosPage } from "../features/scenarios/ScenariosPage";
import { WorkflowPage } from "../features/workflow/WorkflowPage";
import { AppShell } from "./AppShell";
import { NotFoundPage, RouteErrorPage } from "./RouteErrors";

// three.js is large; load the Digital Twin only when it is opened.
const TwinPage = lazy(() => import("../features/twin/TwinPage").then((m) => ({ default: m.TwinPage })));

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000 } } });

export const routes = [
  { path: "/role", element: <RoleSelectPage /> },
  {
    path: "/",
    element: <AppShell />,
    children: [
      {
        // Pathless layer: a page that crashes, or an unknown address, keeps the shell and its navigation.
        errorElement: <RouteErrorPage />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: "workflow", element: <WorkflowPage /> },
          { path: "research", element: <ResearchPage /> },
          { path: "biomass", element: <BiomassPage /> },
          { path: "process", element: <ProcessPage /> },
          { path: "pyrolysis", element: <PyrolysisPage /> },
          { path: "gasification", element: <GasificationPage /> },
          { path: "calculations", element: <CalculationsPage /> },
          {
            path: "twin",
            element: (
              <Suspense fallback={<div className="label p-6">Loading 3D view…</div>}>
                <TwinPage />
              </Suspense>
            ),
          },
          { path: "analytics", element: <AnalyticsPage /> },
          { path: "scenarios", element: <ScenariosPage /> },
          { path: "ai", element: <AiPage /> },
          { path: "reports", element: <ReportsPage /> },
          { path: "history", element: <HistoryPage /> },
          { path: "*", element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

const router = createBrowserRouter(routes);

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
