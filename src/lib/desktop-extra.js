export const desktopRecipes = [
  ["sidebar-defaults", /^\[Sidebar\] Decouple SidebarService from the features it shows\.?$/i,
    "browser/ui/sidebar/profile_built_in_item_provider.cc", "Built-in sidebar order",
    "The fresh sidebar shows Leo AI, Brave Talk, Brave Wallet, Bookmarks and Reading List in order. Brave News is absent before opt-in.",
    { fixture: "native-ui" }],
  ["alias-resources", /^Moved? Email aliases popup resources? from settings\.?$/i,
    "browser/ui/webui/email_aliases/email_aliases_panel_ui.cc", "Email aliases popup resources",
    "The panel and promo pages load their own scripts and the promo shows Get started. This checks resource loading only. Sign-up and automatic display are untested.",
    { flagId: "brave-email-aliases", flag: "EmailAliases" }],
];
