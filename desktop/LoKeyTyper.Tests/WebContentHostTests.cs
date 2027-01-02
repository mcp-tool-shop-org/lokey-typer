namespace LoKeyTyper.Tests;

internal static class Check
{
    public static int Failures { get; private set; }

    public static void That(bool condition, string message)
    {
        if (condition)
            return;

        Failures++;
        Console.Error.WriteLine("FAIL " + message);
    }
}

public static class WebContentHostTests
{
    public static void Run()
    {
        var root = Path.Combine(Path.GetTempPath(), "lokey-host-" + Guid.NewGuid().ToString("N"));
        var outside = Path.Combine(Path.GetTempPath(), "lokey-outside-" + Guid.NewGuid().ToString("N") + ".txt");
        try
        {
            Directory.CreateDirectory(root);
            File.WriteAllText(Path.Combine(root, "index.html"), "index");
            File.WriteAllText(Path.Combine(root, "app.js"), "script");
            File.WriteAllText(Path.Combine(root, "sw.js"), "worker");
            File.WriteAllText(outside, "secret");

            PackageFileStaysInside(root);
            ClientRouteServesIndex(root);
            RootedDocumentStaysInside(root, outside);
            RootedSubresourceIsNotFound(root, outside);
            MissingSubresourceIsNotTheSpa(root);
            ServiceWorkerFileStaysInside(root);
            BadUriIs500();
            MissingPagesUseTheDarkShell();
            FailedNavigationRequiresFallback();
            SuccessfulNavigationClearsSplash();
            LaunchTitleFollowsTheException();
            ExternalLinkStaysOnThePage();
            QuietBrowserDropsChrome();
            StartupDropsAPackagedWorker();
            OpenInsideStreamsAPackageFile(root, outside);
            PackagedDocumentDoesNotRegisterAWorker();
        }
        finally
        {
            if (File.Exists(outside))
                File.Delete(outside);
            if (Directory.Exists(root))
                Directory.Delete(root, true);
        }
    }

    private static void PackageFileStaysInside(string root)
    {
        var decision = WebContentHost.OnWebResourceRequested(root, "https://lokey.local/app.js", false);
        Check.That(decision.Kind == HostedResourceKind.File, "package file is served");
        Check.That(decision.Path is not null && WebContentHost.IsInsideContentRoot(root, decision.Path),
            "package file stays inside WebContent");
        Check.That(decision.StatusCode == 200, "package file is 200");
        Check.That(decision.Headers.Contains("javascript", StringComparison.OrdinalIgnoreCase),
            "package script has a script type");
    }

    private static void ClientRouteServesIndex(string root)
    {
        var decision = WebContentHost.OnWebResourceRequested(root, "https://lokey.local/focus", true);
        Check.That(decision.Kind == HostedResourceKind.File, "client route serves a file");
        Check.That(decision.Path is not null
            && decision.Path.EndsWith("index.html", StringComparison.OrdinalIgnoreCase)
            && WebContentHost.IsInsideContentRoot(root, decision.Path),
            "client route stays on index.html inside WebContent");
    }

    private static void RootedDocumentStaysInside(string root, string outside)
    {
        var uri = "https://lokey.local/" + outside.Replace('\\', '/');
        var decision = WebContentHost.OnWebResourceRequested(root, uri, true);
        Check.That(decision.Kind == HostedResourceKind.File, "rooted document falls back to the app");
        Check.That(decision.Path is not null
            && decision.Path.EndsWith("index.html", StringComparison.OrdinalIgnoreCase)
            && WebContentHost.IsInsideContentRoot(root, decision.Path),
            "rooted document stays inside WebContent");
        Check.That(!string.Equals(decision.Path, outside, StringComparison.OrdinalIgnoreCase),
            "rooted document does not read the outside file");
    }

    private static void RootedSubresourceIsNotFound(string root, string outside)
    {
        var uri = "https://lokey.local/" + outside.Replace('\\', '/');
        var decision = WebContentHost.OnWebResourceRequested(root, uri, false);
        Check.That(decision.Kind == HostedResourceKind.NotFound, "escaped subresource is 404");
        Check.That(decision.StatusCode == 404, "escaped subresource status is 404");
        Check.That(decision.Path is null, "escaped subresource does not select a path");
    }

    private static void MissingSubresourceIsNotTheSpa(string root)
    {
        var decision = WebContentHost.OnWebResourceRequested(root, "https://lokey.local/missing.js", false);
        Check.That(decision.Kind == HostedResourceKind.NotFound, "missing script is 404");
        Check.That(decision.Path is null, "missing script is not index.html");
    }

    private static void ServiceWorkerFileStaysInside(string root)
    {
        var decision = WebContentHost.OnWebResourceRequested(root, "https://lokey.local/sw.js", false);
        Check.That(decision.Kind == HostedResourceKind.File, "service worker is served from the package");
        Check.That(decision.Path is not null && WebContentHost.IsInsideContentRoot(root, decision.Path),
            "service worker stays inside WebContent");
    }

    private static void BadUriIs500()
    {
        var decision = WebContentHost.OnWebResourceRequested(Path.GetTempPath(), "not a uri", true);
        Check.That(decision.Kind == HostedResourceKind.Error, "bad uri is an error page");
        Check.That(decision.StatusCode == 500, "bad uri is 500");
        Check.That(!string.IsNullOrEmpty(decision.HtmlBody), "bad uri has a body");
        Check.That(decision.HtmlBody!.Contains("background:#09090b", StringComparison.Ordinal),
            "bad uri page uses the dark shell");
    }

    private static void MissingPagesUseTheDarkShell()
    {
        var missing = WebContentHost.NotFoundPage();
        var failed = WebContentHost.FailurePage();
        Check.That(IsDarkPage(missing.HtmlBody) && missing.HtmlBody!.Contains("Not found.", StringComparison.Ordinal),
            "a missing file is a dark page");
        Check.That(missing.HtmlBody!.Contains("Not found. Reinstall LoKey Typer if this file should be in the package.", StringComparison.Ordinal)
            && missing.HtmlBody.Contains("Reinstall LoKey Typer", StringComparison.Ordinal),
            "a body that is only Not found. fails");
        Check.That(IsDarkPage(failed.HtmlBody) && failed.HtmlBody!.Contains("The page could not be loaded.", StringComparison.Ordinal),
            "a failed load is a dark page");
        Check.That(failed.HtmlBody!.Contains("The page could not be loaded. Try again. If it still fails, reinstall LoKey Typer.", StringComparison.Ordinal)
            && failed.HtmlBody.Contains("Try again.", StringComparison.Ordinal),
            "a failed load says to try again");
    }

    private static bool IsDarkPage(string? html) =>
        html is not null
        && html.Contains("background:#09090b", StringComparison.Ordinal)
        && html.Contains("color:#fafafa", StringComparison.Ordinal);

    private static void FailedNavigationRequiresFallback()
    {
        var outcome = WebContentHost.OnNavigationCompleted(false, "ConnectionAborted", 0);
        Check.That(outcome.FallbackPanelRequired, "failed navigation requires the fallback panel");
        Check.That(!outcome.Unsubscribe, "failed navigation keeps the completion handler");
        Check.That(!outcome.CollapseSplash, "failed navigation leaves the splash up");
        Check.That(outcome.Subtitle == WebContentHost.SplashRetryLead,
            "failed navigation leads with the retry sentence");
        Check.That(outcome.Detail == "ConnectionAborted",
            "failed navigation keeps WebErrorStatus as detail");

        var missing = WebContentHost.OnNavigationCompleted(true, "Unknown", 404);
        Check.That(missing.FallbackPanelRequired && !missing.Unsubscribe && !missing.CollapseSplash,
            "HTTP 404 requires the fallback panel");
        Check.That(missing.Subtitle == WebContentHost.SplashRetryLead && missing.Detail == "HTTP 404",
            "HTTP 404 names the status under the retry sentence");

        var broken = WebContentHost.OnNavigationCompleted(true, "Unknown", 500);
        Check.That(broken.FallbackPanelRequired && !broken.Unsubscribe && !broken.CollapseSplash,
            "HTTP 500 requires the fallback panel");
        Check.That(broken.Subtitle == WebContentHost.SplashRetryLead && broken.Detail == "HTTP 500",
            "HTTP 500 names the status under the retry sentence");
    }

    private static void SuccessfulNavigationClearsSplash()
    {
        var failed = WebContentHost.OnNavigationCompleted(false, "FileNotFound", 0);
        var succeeded = WebContentHost.OnNavigationCompleted(true, "Unknown", 0);
        var loaded = WebContentHost.OnNavigationCompleted(true, "Unknown", 200);
        Check.That(failed.FallbackPanelRequired && !failed.Unsubscribe, "a failure still listens");
        Check.That(failed.Subtitle == WebContentHost.SplashRetryLead && failed.Detail == "FileNotFound",
            "a status of 0 keeps WebErrorStatus as the secondary detail");
        Check.That(succeeded.Unsubscribe && succeeded.CollapseSplash && !succeeded.FallbackPanelRequired,
            "a later success clears the splash");
        Check.That(loaded.Unsubscribe && loaded.CollapseSplash && !loaded.FallbackPanelRequired,
            "HTTP 200 clears the splash");
    }

    private static void LaunchTitleFollowsTheException()
    {
        var missing = WebContentHost.DescribeLaunchFailure(
            "WebView2RuntimeNotFoundException",
            "Couldn't find a compatible WebView2 Runtime installation.");
        Check.That(missing.Title == "WebView2 Runtime Required", "missing runtime keeps the runtime title");
        Check.That(missing.PointsAtRuntimeDownload, "missing runtime points at the download");
        Check.That(missing.Guidance == WebContentHost.RuntimeNextStep,
            "missing runtime says to install it and reopen LoKey Typer");
        Check.That(missing.Detail.Contains("compatible WebView2 Runtime", StringComparison.Ordinal),
            "missing runtime keeps the exception as detail");

        var denied = WebContentHost.DescribeLaunchFailure("UnauthorizedAccessException", "Access is denied.");
        Check.That(denied.Title == "LoKey Typer could not start", "other failures do not say the runtime is required");
        Check.That(!denied.PointsAtRuntimeDownload, "other failures do not send the user to the runtime download");
        Check.That(denied.Guidance == WebContentHost.LaunchNextStep,
            "other failures add a reinstall or try-again step");
        Check.That(denied.Detail == "Access is denied.", "other failures keep the real message as detail");

        var folder = WebContentHost.DescribeLaunchFailure(
            "COMException",
            "The WebView2 user data folder could not be created.");
        Check.That(folder.Title == "LoKey Typer could not start", "a user-data failure is not a runtime title");
        Check.That(folder.Guidance == WebContentHost.LaunchNextStep, "a user-data failure still has a next step");
        Check.That(folder.Detail.Contains("user data folder", StringComparison.Ordinal),
            "a user-data failure keeps its own message as detail");
    }

    private static void ExternalLinkStaysOnThePage()
    {
        var opened = WebContentHost.DescribeExternalLaunch(true, "https://example.com/help");
        Check.That(opened.StayOnPage && opened.Message is null, "a link that opens leaves no notice");

        var blocked = WebContentHost.DescribeExternalLaunch(false, "https://example.com/help");
        Check.That(blocked.StayOnPage, "a link that does not open stays on the page");
        Check.That(blocked.Message == "The link could not be opened. https://example.com/help",
            "a failed link names the address");
    }

    private static void QuietBrowserDropsChrome()
    {
        var quiet = WebContentHost.QuietBrowserSettings();
        Check.That(!quiet.AcceleratorKeys, "browser accelerator keys are off");
        Check.That(!quiet.DevTools, "devtools are off");
        Check.That(!quiet.DefaultContextMenus, "the default context menu is off");
        Check.That(!quiet.StatusBar, "the status bar is off");
        Check.That(!quiet.SwipeNavigation, "swipe navigation is off");
        Check.That(quiet.Zoom, "zoom stays available");
    }

    private static void StartupDropsAPackagedWorker()
    {
        var script = WebContentHost.UnregisterWorkersScript;
        Check.That(script.Contains("serviceWorker", StringComparison.Ordinal), "startup looks for a service worker");
        Check.That(script.Contains("unregister", StringComparison.Ordinal), "startup unregisters a packaged worker");
    }

    private static void OpenInsideStreamsAPackageFile(string root, string outside)
    {
        using (var inside = WebContentHost.OpenInside(root, Path.Combine(root, "index.html")))
        {
            Check.That(inside is not null && inside.CanRead, "a package file opens as a stream");
            Check.That(inside is not null && inside.ReadByte() >= 0, "the stream can be read off the caller");
        }

        Check.That(WebContentHost.OpenInside(root, outside) is null, "a path outside WebContent is not opened");
    }

    private static void PackagedDocumentDoesNotRegisterAWorker()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        FileInfo? index = null;
        while (dir is not null)
        {
            var fresh = Path.Combine(dir.FullName, "desktop", "LoKeyTyper", "obj", "WebContent", "index.html");
            if (File.Exists(fresh))
            {
                index = new FileInfo(fresh);
                break;
            }
            dir = dir.Parent;
        }

        Check.That(index is not null, "fresh desktop obj/WebContent/index.html is built");
        if (index is null)
            return;

        var html = File.ReadAllText(index.FullName);
        Check.That(!html.Contains("registerSW", StringComparison.Ordinal), "packaged index does not register a service worker");
        Check.That(!File.Exists(Path.Combine(index.DirectoryName!, "sw.js")), "desktop build does not emit a service worker");
    }
}
