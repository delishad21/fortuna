import { notFound } from "next/navigation";
import { getCategories } from "@/app/actions/categories";
import { CategoryPage } from "@/components/settings/CategoryPage";
import { SettingsSectionFrame } from "@/components/settings/SettingsSectionFrame";

export default async function CategorySettingsPage({ params }: { params: Promise<{ categoryId: string }> }) {
  const { categoryId } = await params;
  const categories = await getCategories({ scope: "management" });
  const category = categories.find((item) => item.id === categoryId);
  if (!category) notFound();
  return (
    <SettingsSectionFrame section="categories" back={{ href: "/settings/categories", label: "Categories" }}>
      <CategoryPage key={category.id} category={category} categories={categories} />
    </SettingsSectionFrame>
  );
}
