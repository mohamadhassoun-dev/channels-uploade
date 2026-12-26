import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import PlayoutLayout from "./components/PlayoutLayout";
import ChannelsPage from "./pages/Channels";
import ChannelDetailPage from "./pages/ChannelDetail";
import ConfigurationPage from "./pages/Configuration";
import LogsPage from "./pages/Logs";
import OutputsPage from "./pages/Outputs";
import SystemStatusPage from "./pages/SystemStatus";
import UsagePage from "./pages/Usage";
import DownloadsPage from "./pages/Downloads";
import TaskManagerPage from "./pages/TaskManager";

const DownloadsArPage = () => <DownloadsPage queue="ar" />;
const DownloadsEnPage = () => <DownloadsPage queue="en" />;

function Router() {
  return (
    <PlayoutLayout>
      <Switch>
        <Route path="/" component={ChannelsPage} />
        <Route path="/channels" component={ChannelsPage} />
        <Route path="/channels/:id" component={ChannelDetailPage} />
        <Route path="/configuration" component={ConfigurationPage} />
        <Route path="/outputs" component={OutputsPage} />
        <Route path="/logs" component={LogsPage} />
        <Route path="/system" component={SystemStatusPage} />
        <Route path="/usage" component={UsagePage} />
        <Route path="/downloads" component={DownloadsArPage} />
        <Route path="/downloads/ar" component={DownloadsArPage} />
        <Route path="/downloads/en" component={DownloadsEnPage} />
        <Route path="/task-manager" component={TaskManagerPage} />
        <Route component={NotFound} />
      </Switch>
    </PlayoutLayout>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <Toaster theme="dark" position="top-right" />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
