# Cloudflare R2 map storage

The VTT supports local files by default and Cloudflare R2 when configured. With R2 enabled, new map and token images are uploaded to the bucket and player browsers load them directly from Cloudflare. Existing local images continue to work.

## Cloudflare setup

1. In the Cloudflare dashboard, open **Storage & databases > R2**, finish the R2 signup, and create a Standard bucket named `nicks-vtt-maps`.
2. In the bucket settings, enable the **Public Development URL** for initial testing. Copy the `https://pub-....r2.dev` address without a trailing slash.
3. Add this bucket CORS policy. You can replace `*` with the public address of your VTT later.

```json
[
  {
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag", "Content-Length"],
    "MaxAgeSeconds": 86400
  }
]
```

4. From R2, choose **Manage R2 API Tokens** and create an Account API token with **Object Read & Write** access, restricted to the `nicks-vtt-maps` bucket.
5. Copy the Account ID, Access Key ID, and Secret Access Key. The secret is only shown once.
6. Open `.env` in this project, paste those values and the public URL, then change `MAP_STORAGE=local` to `MAP_STORAGE=r2`.
7. Rebuild the containers:

```powershell
docker compose up -d --build
```

Upload a new test map. Its image should have a `pub-....r2.dev` request in the browser Network panel. Do not delete `server/data`: it contains the campaign database and any maps uploaded before R2 was enabled.

For long-term production use, attach a custom domain to the bucket in Cloudflare and replace `R2_PUBLIC_URL` with it. The development URL is rate-limited.
