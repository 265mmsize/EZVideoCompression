using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Threading;

namespace NextPlayer.Desktop.Views;

public partial class MainWindow
{
    private readonly DispatcherTimer chromeTimer = new(DispatcherPriority.Background) { Interval = TimeSpan.FromMilliseconds(150) };
    private long lastChromeActivity;
    private CursorPoint lastPointer;
    private bool previousPlaylistVisible;
    private KeyEventArgs? lastKeyEvent;
    private object[] savedColumnWidths = [], savedColumnMinimums = [];
    [StructLayout(LayoutKind.Sequential)]
    private struct CursorPoint { public int X, Y; }
    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetCursorPos(out CursorPoint point);

    private void InitializeFullscreenChrome() => chromeTimer.Tick += OnChromeTick;

    private void ApplyFullscreen()
    {
        if (vm.FullScreen)
        {
            previousState = WindowState;
            previousPlaylistVisible = vm.PlaylistVisible;
            savedColumnWidths = VideoStage.ColumnDefinitions.Skip(1).Select(c=>c.ReadLocalValue(ColumnDefinition.WidthProperty)).ToArray();
            savedColumnMinimums = VideoStage.ColumnDefinitions.Skip(1).Select(c=>c.ReadLocalValue(ColumnDefinition.MinWidthProperty)).ToArray();
            vm.PlaylistVisible = false;
            LayoutRoot.Children.Remove(HeaderControls);
            LayoutRoot.Children.Remove(ErrorBanner);
            LayoutRoot.Children.Remove(TransportControls);
            OverlayTopContent.Children.Add(HeaderControls);
            OverlayTopContent.Children.Add(ErrorBanner);
            OverlayBottom.Child = TransportControls;
            VideoStage.Children.Remove(PlaylistPanel);
            OverlaySurface.Children.Add(PlaylistPanel);
            PlaylistPanel.Width = 280;
            PlaylistPanel.HorizontalAlignment = HorizontalAlignment.Right;
            PlaylistPanel.Margin = new Thickness(12, 70, 12, 150);
            LayoutRoot.Margin = new Thickness(0);
            VideoFrame.BorderThickness = new Thickness(0);
            VideoFrame.CornerRadius = new CornerRadius(0);
            DiagnosticsPanel.Visibility = Visibility.Collapsed;
            Grid.SetRow(VideoStage, 0); Grid.SetRowSpan(VideoStage, 5);
            foreach (var column in VideoStage.ColumnDefinitions.Skip(1))
            { column.MinWidth = 0; column.Width = new GridLength(0); }
            WindowState = WindowState.Normal;
            WindowStyle = WindowStyle.None;
            ResizeMode = ResizeMode.NoResize;
            WindowState = WindowState.Maximized;
            GetCursorPos(out lastPointer);
            // Enter unobstructed. The first actual pointer movement reveals the controls.
            OverlayTop.Visibility = OverlayBottom.Visibility = Visibility.Collapsed;
            lastChromeActivity = Environment.TickCount64;
            chromeTimer.Start();
        }
        else
        {
            chromeTimer.Stop();
            OverlayTopContent.Children.Remove(HeaderControls);
            OverlayTopContent.Children.Remove(ErrorBanner);
            OverlayBottom.Child = null;
            LayoutRoot.Children.Add(HeaderControls);
            LayoutRoot.Children.Add(ErrorBanner);
            LayoutRoot.Children.Add(TransportControls);
            OverlaySurface.Children.Remove(PlaylistPanel);
            VideoStage.Children.Add(PlaylistPanel);
            PlaylistPanel.Width = double.NaN;
            PlaylistPanel.HorizontalAlignment = HorizontalAlignment.Stretch;
            PlaylistPanel.Margin = new Thickness(0);
            LayoutRoot.Margin = new Thickness(12);
            VideoFrame.BorderThickness = new Thickness(1);
            VideoFrame.CornerRadius = new CornerRadius(6);
            DiagnosticsPanel.Visibility = Visibility.Visible;
            Grid.SetRow(VideoStage, 2); Grid.SetRowSpan(VideoStage, 1);
            for(int index=1;index<VideoStage.ColumnDefinitions.Count;index++)
            {
                var column=VideoStage.ColumnDefinitions[index];
                RestoreColumn(column,ColumnDefinition.WidthProperty,savedColumnWidths[index-1]);
                RestoreColumn(column,ColumnDefinition.MinWidthProperty,savedColumnMinimums[index-1]);
            }
            vm.PlaylistVisible = previousPlaylistVisible;
            OverlayTop.Visibility = OverlayBottom.Visibility = Visibility.Collapsed;
            WindowState = WindowState.Normal;
            WindowStyle = WindowStyle.SingleBorderWindow;
            ResizeMode = ResizeMode.CanResize;
            WindowState = previousState;
        }
    }

    private static void RestoreColumn(ColumnDefinition column, DependencyProperty property, object value)
    { if(ReferenceEquals(value,DependencyProperty.UnsetValue))column.ClearValue(property);else column.SetValue(property,value); }

    private void ShowFullscreenChrome()
    {
        if (!vm.FullScreen || closing) return;
        lastChromeActivity = Environment.TickCount64;
        OverlayTop.Visibility = OverlayBottom.Visibility = Visibility.Visible;
    }

    private void OnChromeTick(object? sender, EventArgs e)
    {
        if (!vm.FullScreen || closing) return;
        bool hasPointer=GetCursorPos(out var point);
        if (hasPointer)
        {
            bool moved = point.X != lastPointer.X || point.Y != lastPointer.Y;
            lastPointer = point;
            var position = PointFromScreen(new Point(point.X, point.Y));
            if (moved && position.X >= 0 && position.Y >= 0 && position.X <= ActualWidth && position.Y <= ActualHeight)
                ShowFullscreenChrome();
        }
        // Transparent native-video airspace can leave WPF IsMouseOver stale. Use screen geometry.
        if ((hasPointer && (PointerWithin(OverlayTop,point) || PointerWithin(OverlayBottom,point) || PointerWithin(PlaylistPanel,point))) ||
            Mouse.Captured is not null || OverlaySurface.ContextMenu?.IsOpen == true || vm.Error is not null)
        { ShowFullscreenChrome(); return; }
        if (Environment.TickCount64 - lastChromeActivity >= 2200)
            OverlayTop.Visibility = OverlayBottom.Visibility = Visibility.Collapsed;
    }

    private static bool PointerWithin(FrameworkElement element, CursorPoint pointer)
    {
        if (!element.IsVisible || element.ActualWidth <= 0 || element.ActualHeight <= 0) return false;
        var first=element.PointToScreen(new Point(0,0));
        var last=element.PointToScreen(new Point(element.ActualWidth,element.ActualHeight));
        return pointer.X>=first.X && pointer.X<=last.X && pointer.Y>=first.Y && pointer.Y<=last.Y;
    }
}
