using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Effects;
using NextPlayer.Domain.Models;

namespace NextPlayer.Desktop.Views;

public partial class MainWindow
{
    private readonly TextBlock primaryCaption = new() { Foreground = Brushes.White, FontFamily = new FontFamily("Segoe UI, Malgun Gothic"), TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center, FontWeight = FontWeights.SemiBold };
    private readonly TextBlock secondaryCaption = new() { Foreground = new SolidColorBrush(Color.FromRgb(255, 230, 157)), FontFamily = new FontFamily("Segoe UI, Malgun Gothic"), TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center, FontWeight = FontWeights.SemiBold };
    private Border primaryCaptionBox = null!, secondaryCaptionBox = null!;
    private DualCaptionFrame? captionFrame;
    private void InitializeDualCaptions()
    {
        Border Box(TextBlock text, string id)
        {
            AutomationProperties.SetAutomationId(text, id);
            return new Border { Child = text, Visibility = Visibility.Collapsed, Padding = new Thickness(8,4,8,4), CornerRadius = new CornerRadius(4), ClipToBounds = true,
                Background = new SolidColorBrush(Color.FromArgb(102,0,0,0)), Effect = new DropShadowEffect { BlurRadius = 5, ShadowDepth = 1, Opacity = .8, Color = Colors.Black } };
        }
        primaryCaptionBox = Box(primaryCaption, "PrimaryCaption"); secondaryCaptionBox = Box(secondaryCaption, "SecondaryCaption");
        CaptionLayer.Children.Add(primaryCaptionBox); CaptionLayer.Children.Add(secondaryCaptionBox);
        CaptionLayer.SizeChanged += (_, _) => ArrangeDualCaptions();
        vm.SourceChanging += ClearDualCaptions;
    }
    public void ApplyDualCaption(string expectedMediaPath, DualCaptionFrame frame)
    {
        Dispatcher.VerifyAccess();
        frame = DualCaptionFrame.Validate(frame);
        if (vm.CurrentPath is null || !StringComparer.OrdinalIgnoreCase.Equals(System.IO.Path.GetFullPath(vm.CurrentPath), System.IO.Path.GetFullPath(expectedMediaPath)) ||
            vm.State is not (PlaybackState.Playing or PlaybackState.Paused))
            throw new InvalidOperationException("재생 영상이 변경되어 이중 자막을 적용하지 않았습니다.");
        if (!frame.Enabled) { ClearDualCaptions(); return; }
        captionFrame = frame;
        primaryCaption.Text = frame.Primary; secondaryCaption.Text = frame.Secondary;
        primaryCaption.FontSize = secondaryCaption.FontSize = frame.FontSize;
        primaryCaptionBox.Visibility = string.IsNullOrWhiteSpace(frame.Primary) ? Visibility.Collapsed : Visibility.Visible;
        secondaryCaptionBox.Visibility = string.IsNullOrWhiteSpace(frame.Secondary) ? Visibility.Collapsed : Visibility.Visible;
        ArrangeDualCaptions();
    }
    private void ClearDualCaptions()
    {
        captionFrame = null;
        primaryCaption.Text = secondaryCaption.Text = "";
        primaryCaptionBox.Visibility = secondaryCaptionBox.Visibility = Visibility.Collapsed;
    }
    private void ArrangeDualCaptions()
    {
        if (captionFrame is not { } frame || CaptionLayer.ActualWidth <= 0 || CaptionLayer.ActualHeight <= 0) return;
        void Place(Border box, double x, double y)
        {
            var width = CaptionLayer.ActualWidth; var height = CaptionLayer.ActualHeight;
            box.Width = box.Height = double.NaN;
            box.MaxWidth = Math.Max(1,width - 16); box.MaxHeight = Math.Max(1,height - 16);
            box.Measure(new Size(box.MaxWidth,box.MaxHeight));
            var bounds = CaptionPlacement.Place(width,height,box.DesiredSize.Width,box.DesiredSize.Height,x,y);
            box.Width = bounds.Width; box.Height = bounds.Height;
            Canvas.SetLeft(box,bounds.Left); Canvas.SetTop(box,bounds.Top);
        }
        Place(primaryCaptionBox,frame.PrimaryX,frame.PrimaryY);
        Place(secondaryCaptionBox,frame.SecondaryX,frame.SecondaryY);
    }
}
