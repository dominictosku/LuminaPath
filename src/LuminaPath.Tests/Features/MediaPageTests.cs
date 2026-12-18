using LuminaPath.Features.Media.Models;

namespace LuminaPath.Tests.Features;

public class MediaPageTests
{
    [Theory]
    [InlineData(0, 5, 1, 1, 0, 0)]
    [InlineData(48, 2, 1, 1, 0, 48)]
    [InlineData(49, -1, 1, 2, 0, 48)]
    [InlineData(49, 2, 2, 2, 48, 1)]
    [InlineData(96, 3, 2, 2, 48, 48)]
    [InlineData(605, 13, 13, 13, 576, 29)]
    public void ClampsToAvailableResults(int total, int requested, int current, int pages, int offset, int length)
    {
        var page = new MediaPage(requested, total);
        Assert.Equal(current, page.Number);
        Assert.Equal(pages, page.Count);
        Assert.Equal(offset, page.Offset);
        Assert.Equal(length, page.Length);
    }

    [Fact]
    public void NumberedButtonsStayBoundedAndIncludeCurrentPageAndBothEnds()
    {
        for (var pages = 1; pages <= 50; pages++)
        {
            for (var current = 1; current <= pages; current++)
            {
                var buttons = new MediaPage(current, pages * MediaPage.Size).Buttons().ToArray();
                Assert.Equal(Math.Min(7, pages), buttons.Length);
                Assert.Equal(1, buttons.First());
                Assert.Equal(pages, buttons.Last());
                Assert.Contains(current, buttons);
                for (var i = 1; i < buttons.Length; i++)
                {
                    if (buttons[i] is null)
                        Assert.True(buttons[i + 1] - buttons[i - 1] > 2);
                    else if (buttons[i - 1] is int previous)
                        Assert.Equal(previous + 1, buttons[i]);
                }
            }
        }
    }
}
