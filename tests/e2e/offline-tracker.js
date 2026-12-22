import { expect, test as base } from "@playwright/test";

export { expect };

// These specs exercise local state and sample data, not GitHub availability.
// Intercept at the context level so links opened in new tabs are offline too.
export const test = base.extend({
  page: async ({ page, context }, use) => {
    await context.route("https://api.github.com/**", (route) => {
      if (new URL(route.request().url()).pathname === "/rate_limit") {
        return route.fulfill({ json: { resources: {} } });
      }
      return route.fulfill({ status: 404, json: { message: "Not Found" } });
    });
    await context.route("https://github.com/**", (route) => route.fulfill({ body: "Test PR" }));
    await use(page);
  },
});
