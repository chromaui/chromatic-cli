import { expect, test } from '@chromatic-com/playwright';

test('Button', async ({ page }) => {
  await page.goto('/button');
  await expect(page.getByRole('button')).toHaveText('Button New');
});
