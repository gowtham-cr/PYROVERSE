import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  message: string;
}

/** Prevents WebGL context loss or unsupported GPU environments from crashing the Digital Twin UI. */
export class TwinSceneBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || "WebGL rendering error" };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Captured into fallback UI cleanly
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 bg-inset/80 p-6 text-center">
          <p className="text-[13.5px] font-medium text-text-primary">
            {this.props.fallbackTitle ?? "3D WebGL viewport unavailable in this browser context"}
          </p>
          <p className="max-w-md text-[12px] text-text-secondary">
            Simulation results, equipment temperatures and stream flows remain available in the inspector and tables below ({this.state.message}).
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

