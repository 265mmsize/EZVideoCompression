import { Component, type ReactNode } from 'react';
import { Button } from '../components/ui';

/** A failed feature should leave navigation and other workspaces available. */
export class WorkspaceBoundary extends Component<
  { children: ReactNode; onRetry: () => void },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    if (this.state.failed)
      return (
        <div role="alert" className="workspace-error">
          <h2>화면을 불러오지 못했습니다</h2>
          <p>다시 시도하거나 왼쪽 메뉴에서 다른 작업 공간을 열어주세요.</p>
          <Button variant="secondary" onClick={this.props.onRetry}>
            다시 시도
          </Button>
        </div>
      );
    return this.props.children;
  }
}
