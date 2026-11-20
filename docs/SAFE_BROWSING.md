# Google Safe Browsing review checklist

Application code cannot remove a Google Safe Browsing warning. Check the listing,
request a review, and establish a stable custom-domain reputation:

1. Check the status at <https://transparencyreport.google.com/safe-browsing/search>.
2. Add and verify the site in Google Search Console, open **Security Issues**, and
   request a review.
3. Report the false positive at
   <https://safebrowsing.google.com/safebrowsing/report_error/>.
4. Move to a custom domain (for example `app.<businessname>.in`) added in Vercel.
   The long random `vercel.app` subdomain with a login form is a common false-positive
   trigger, and a clean domain with its own reputation is the most durable fix.
5. Also submit the URL at Microsoft SmartScreen's feedback page:
   <https://feedback.smartscreen.microsoft.com/>.
