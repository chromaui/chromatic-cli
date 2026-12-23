import { Context } from '../../types';

const ConfirmShareMutation = `
  mutation ConfirmShare($shareId: ID!, $status: ShareStatus!) {
    confirmStorybookShare(shareId: $shareId, status: $status) {
      status
      daysToExpire
    }
  }
`;

interface ConfirmShareResult {
  confirmStorybookShare: {
    status: string;
    daysToExpire: number;
  };
}

export type ConfirmShareStatus = 'complete' | 'error' | 'cancelled';

/**
 * Report the final status of a share upload to the backend.
 *
 * @param ctx The task context, used for the GraphQL client and user token.
 *
 * @returns The share's status and the days until it expires, as the backend reports them.
 */
export async function confirmShare(ctx: Context, status: ConfirmShareStatus) {
  if (!ctx.share?.shareId) {
    throw new Error('Missing share ID in context');
  }

  const { confirmStorybookShare: result } = await ctx.client.runQuery<ConfirmShareResult>(
    ConfirmShareMutation,
    { shareId: ctx.share.shareId, status },
    {
      endpoint: `${ctx.env.CHROMATIC_INDEX_URL}/api`,
      headers: { Authorization: `Bearer ${ctx.options.userToken}` },
    }
  );
  return result;
}
