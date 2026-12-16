import { expect, test } from '@chromatic-com/playwright';

test('Badge', async ({ page }) => {
  await page.goto('/badge');
  await expect(page.getByText('New')).toBeVisible();
});
