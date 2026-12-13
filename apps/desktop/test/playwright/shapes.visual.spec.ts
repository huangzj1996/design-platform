import path from 'node:path';
import { expect, test } from './desktop';

test('画布渲染圆角矩形和半透明椭圆', async ({ desktop }) => {
  const { app, page } = desktop;
  // Replace only the native file picker. The app still reads and validates the file.
  await app.evaluate(
    ({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    },
    path.resolve(__dirname, 'fixtures/shapes.json'),
  );
  await page.getByTestId('home-empty').getByTestId('home-open').click();
  await expect(
    page.getByTestId('canvas-stage').locator('canvas').first(),
  ).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot('shapes.png', {
    clip: { x: 360, y: 200, width: 480, height: 320 },
  });
});
