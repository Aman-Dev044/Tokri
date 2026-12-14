import { BadRequestException } from '@nestjs/common';
import { Model } from 'mongoose';

import { Issue, IssueDocument } from '../../database/schemas/issue.schema';

/**
 * Allocates the next `ISS-YYYYMMDD-NNNN` and inserts.
 *
 * The code is derived from the highest one already issued today rather
 * than from a count, so a deleted ticket can never cause a reuse. The
 * unique index is the real guarantee: two tickets filed at the same
 * instant both compute the same next number and one of them loses the
 * insert, which is why this retries instead of trusting the read.
 *
 * Shared by the admin console and `/support/tickets`, so a ticket opened
 * from the app and one filed by an admin draw from the same sequence.
 */
export async function insertIssueWithCode(
  issues: Model<IssueDocument>,
  payload: Omit<Issue, 'code'>,
  now: Date,
): Promise<IssueDocument> {
  const day = now.toISOString().slice(0, 10).replace(/-/g, '');
  const prefix = `ISS-${day}-`;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const latest = await issues
      .findOne({ code: { $regex: `^${prefix}` } })
      .sort({ code: -1 })
      .select('code')
      .lean<{ code: string } | null>()
      .exec();

    const previous = latest
      ? Number.parseInt(latest.code.slice(prefix.length), 10)
      : 0;
    const next = (Number.isFinite(previous) ? previous : 0) + 1 + attempt;

    try {
      return await issues.create({
        ...payload,
        code: `${prefix}${String(next).padStart(4, '0')}`,
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }

  throw new BadRequestException('Could not allocate an issue code; please retry');
}

function isDuplicateKey(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 11000
  );
}
