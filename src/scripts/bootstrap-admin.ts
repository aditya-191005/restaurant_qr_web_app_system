import {
  bootstrapRootAdmin,
  getBootstrapAdminConfig,
} from "../lib/auth/bootstrap-admin.ts";

async function main() {
  const config = getBootstrapAdminConfig();
  const result = await bootstrapRootAdmin(config);
  console.log(
    `[mise:bootstrap-admin] ${result.status.toUpperCase()} root admin ${result.staffId} (${result.restaurantId}/${result.branchId})`,
  );
}

main().catch((err) => {
  const message =
    err instanceof Error ? err.message : "Unknown bootstrap error";
  console.error(`[mise:bootstrap-admin] FAILED: ${message}`);
  process.exit(1);
});
