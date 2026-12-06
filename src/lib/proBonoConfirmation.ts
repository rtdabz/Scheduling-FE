import type { ConfirmOptions } from '../context/ToastContext';

export async function withProBonoConfirmation<T>(
  confirm: (options: ConfirmOptions) => Promise<boolean>,
  save: (confirmation: { pro_bono_confirmation?: string }) => Promise<T>,
): Promise<T | undefined> {
  let confirmation: { pro_bono_confirmation?: string } = {};

  for (;;) {
    try {
      return await save(confirmation);
    } catch (error) {
      const response = (error as { response?: { status?: number; data?: {
        message?: string;
        pro_bono_confirmation_required?: { token?: string };
      } } })?.response;
      const token = response?.data?.pro_bono_confirmation_required?.token;
      if (response?.status !== 422 || typeof token !== 'string' || token === confirmation.pro_bono_confirmation) {
        throw error;
      }

      const proceed = await confirm({
        title: 'Confirm final Pro-Bono assignment',
        message: response.data?.message ?? 'This assignment exceeds the teaching limit and will be marked Pro-Bono.',
        confirmLabel: 'Proceed',
        cancelLabel: 'Cancel',
        variant: 'warning',
        appearance: 'workflow',
      });
      if (!proceed) return undefined;
      confirmation = { pro_bono_confirmation: token };
    }
  }
}
