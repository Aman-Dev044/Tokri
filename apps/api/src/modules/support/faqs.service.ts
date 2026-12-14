import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { JwtUser } from '../../common/decorators/current-user.decorator';
import { Setting, SettingDocument } from '../../database/schemas/setting.schema';
import { AuditService } from '../admin/audit/audit.service';
import { FaqCategory, FaqDto, FaqQueryDto, FAQ_CATEGORIES } from './dto';

export interface FaqView {
  id: string;
  category: FaqCategory;
  question: string;
  answer: string;
  audience: 'all' | 'customer' | 'delivery' | 'vendor';
}

const KEY = 'supportFaqs';

/**
 * Shown until an admin saves a list of their own. Written for this
 * platform's real rules — the 2-minute free-cancel window is the
 * customer cancel rule, COD needs exact cash, refunds go back to source.
 */
const DEFAULT_FAQS: readonly Omit<FaqView, 'id'>[] = [
  {
    category: 'orders',
    audience: 'customer',
    question: 'Where is my order?',
    answer:
      'Open My Orders and tap the order, then Track Order. You will see each stage and, once a ' +
      'delivery partner has it, their name and a call button.',
  },
  {
    category: 'orders',
    audience: 'customer',
    question: 'Can I cancel my order?',
    answer:
      'Yes, until the store accepts it. Open the order and tap Cancel Order. After the store ' +
      'starts packing, contact support from the order screen instead.',
  },
  {
    category: 'payments',
    audience: 'customer',
    question: 'My money was deducted but the order shows unpaid.',
    answer:
      'Payments are confirmed by the bank a few seconds to a few minutes later. If it still ' +
      'shows unpaid after 30 minutes the amount is refunded automatically to the original ' +
      'payment method within 5-7 working days.',
  },
  {
    category: 'payments',
    audience: 'customer',
    question: 'When will I get my refund?',
    answer:
      'Refunds go back to the original payment method. UPI and wallets usually take 1-3 days, ' +
      'cards 5-7 working days. You get a notification when the refund is initiated.',
  },
  {
    category: 'delivery',
    audience: 'customer',
    question: 'Why do I need to share an OTP at delivery?',
    answer:
      'The OTP proves the order reached you. Share it only with the delivery partner, at your ' +
      'door, after you have the bag.',
  },
  {
    category: 'account',
    audience: 'all',
    question: 'How do I change my phone number or email?',
    answer:
      'Go to Profile → Edit Profile. Changing either needs your current password, and a new ' +
      'phone number is verified with an OTP.',
  },
  {
    category: 'account',
    audience: 'customer',
    question: 'How do I delete my account?',
    answer:
      'Settings → Delete account. You cannot delete it while an order is still on its way. ' +
      'Past orders are kept without your name for tax records.',
  },
  {
    category: 'delivery',
    audience: 'delivery',
    question: 'When are my earnings paid out?',
    answer:
      'Delivery earnings are added to your wallet after each completed delivery. See ' +
      'Earnings & payouts for the payout schedule and history.',
  },
  {
    category: 'delivery',
    audience: 'delivery',
    question: 'The customer is not answering. What should I do?',
    answer:
      'Call twice from the order screen and wait a few minutes. If you still cannot reach ' +
      'them, use Report failed delivery and choose the reason.',
  },
  {
    category: 'stores',
    audience: 'vendor',
    question: 'How do I pause my store for a holiday?',
    answer:
      'Settings → Working Hours → Vacation / Holiday Pause. The store closes immediately and ' +
      'stays closed until you end the pause and open it again.',
  },
  {
    category: 'stores',
    audience: 'vendor',
    question: 'When are settlements paid?',
    answer:
      'Earnings → Settlement History lists every payout with its breakdown: gross sales, ' +
      'commission and the net amount sent to your bank.',
  },
];

@Injectable()
export class SupportFaqsService {
  constructor(
    @InjectModel(Setting.name) private readonly settings: Model<SettingDocument>,
    private readonly audit: AuditService,
  ) {}

  async list(query: FaqQueryDto = {}): Promise<FaqView[]> {
    let faqs = await this.all();
    if (query.audience) {
      faqs = faqs.filter((faq) => faq.audience === 'all' || faq.audience === query.audience);
    }
    if (query.q) {
      const needle = query.q.toLowerCase();
      faqs = faqs.filter(
        (faq) =>
          faq.question.toLowerCase().includes(needle) ||
          faq.answer.toLowerCase().includes(needle),
      );
    }
    return faqs;
  }

  /** Replaces the whole list. Order is the order shown in the apps. */
  async replace(faqs: FaqDto[], actor: JwtUser): Promise<FaqView[]> {
    const before = await this.all();
    const value = faqs.map((faq) => ({
      category: faq.category,
      question: faq.question.trim(),
      answer: faq.answer.trim(),
      audience: faq.audience ?? 'all',
    }));

    await this.settings
      .updateOne(
        { key: KEY },
        {
          $set: {
            value,
            updatedBy: Types.ObjectId.isValid(actor.sub) ? new Types.ObjectId(actor.sub) : null,
          },
        },
        { upsert: true },
      )
      .exec();

    await this.audit.record({
      action: 'support.faqs.replace',
      entity: 'Setting',
      entityId: KEY,
      before: { count: before.length },
      after: { count: value.length },
      actor,
    });

    return this.all();
  }

  private async all(): Promise<FaqView[]> {
    const row = await this.settings
      .findOne({ key: KEY })
      .lean<{ value?: unknown } | null>()
      .exec();
    const stored = Array.isArray(row?.value) ? (row.value as unknown[]) : null;
    const source = stored ?? DEFAULT_FAQS;

    // A malformed stored row is skipped, never served.
    return source.flatMap((item, index) => {
      const faq = item as Partial<FaqView>;
      if (
        typeof faq.question !== 'string' ||
        typeof faq.answer !== 'string' ||
        !FAQ_CATEGORIES.includes(faq.category as FaqCategory)
      ) {
        return [];
      }
      return [
        {
          id: `faq-${index + 1}`,
          category: faq.category as FaqCategory,
          question: faq.question,
          answer: faq.answer,
          audience: faq.audience ?? 'all',
        },
      ];
    });
  }
}
