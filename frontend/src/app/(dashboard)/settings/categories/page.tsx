import { getCategories } from "@/app/actions/categories";
import { getCurrentUser } from "@/app/actions/user";
import { CategoriesSection } from "@/components/settings/sections/CategoriesSection";
import { SettingsSectionFrame } from "@/components/settings/SettingsSectionFrame";

export default async function CategoriesSettingsPage() {
  const [user, categories] = await Promise.all([getCurrentUser(), getCategories({ scope: "management" })]);
  return (
    <SettingsSectionFrame section="categories">
      <CategoriesSection user={user} initialCategories={categories} />
    </SettingsSectionFrame>
  );
}
