import "reflect-metadata";

import ApplicationLogger from "@companieshouse/structured-logging-node/lib/ApplicationLogger";
import { Request } from "express";
import { inject } from "inversify";
import { provide } from "inversify-binding-decorators";

import ApplicationStatus from "app/models/dto/applicationStatus.enum";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import PaymentMethod from "app/models/dto/paymentMethod.enum";
import Optional from "app/models/optional";
import DissolutionSession from "app/models/session/dissolutionSession.model";
import DissolutionService from "app/services/dissolution/dissolution.service";
import PaymentService from "app/services/payment/payment.service";
import SessionService from "app/services/session/session.service";
import TransactionService from "app/services/transaction/transaction.service";

/**
 * Encapsulates the payment steps that differ between legacy dissolutions (identified by their application reference)
 * and transaction model dissolutions (identified by their transaction id).
 */
@provide(PaymentJourneyService)
export default class PaymentJourneyService {
    public constructor(
        @inject(SessionService) private readonly sessionService: SessionService,
        @inject(DissolutionService) private readonly dissolutionService: DissolutionService,
        @inject(PaymentService) private readonly paymentService: PaymentService,
        @inject(TransactionService) private readonly transactionService: TransactionService,
        @inject(ApplicationLogger) private readonly logger: ApplicationLogger
    ) {}

    /**
     * For a transaction model dissolution with an account payment recorded but a transaction that is not yet closed
     * (closing failed after the payment was recorded), the transaction is closed here to complete the account payment.
     */
    public async isAlreadyPaid(req: Request, dissolution: DissolutionGetResponse): Promise<boolean> {
        const transactionId: Optional<string> = dissolution.transaction_id;

        if (!transactionId) {
            return dissolution.application_status === ApplicationStatus.PAID;
        }

        const token: string = this.getToken(req);
        const isPaid = await this.transactionService.isTransactionPaid(token, transactionId);
        const isAccountPayment = dissolution.payment_method === PaymentMethod.ACCOUNT;

        if (!isPaid && isAccountPayment) {
            this.logger.info(`Completing account payment for transaction ${transactionId} that was not closed`);
            await this.closeAccountPaidTransaction(token, transactionId);
            return true;
        }

        return isPaid;
    }

    /**
     * Starts a card payment session and returns its URL. Returns undefined for a transaction model dissolution
     * whose transaction no longer requires payment (closing it has filed the dissolution).
     */
    public async startCardPayment(
        req: Request,
        dissolution: DissolutionGetResponse,
        paymentStateUUID: string,
        paymentRedirectURI: string
    ): Promise<Optional<string>> {
        const token: string = this.getToken(req);
        const transactionId: Optional<string> = dissolution.transaction_id;

        if (!transactionId) {
            return this.paymentService.generatePaymentURL(
                token,
                dissolution.application_reference,
                paymentStateUUID,
                paymentRedirectURI
            );
        }

        // Safe to call again if the transaction is "closed pending payment" (resume / retry), each call starts a new payment session.
        const paymentSessionUrl: Optional<string> = await this.transactionService.closeTransaction(
            token,
            transactionId
        );

        if (!paymentSessionUrl) {
            this.logger.error(`Transaction ${transactionId} closed without requiring a card payment`);
            return undefined;
        }

        return this.paymentService.generateTransactionPaymentURL(
            token,
            paymentSessionUrl,
            transactionId,
            paymentStateUUID,
            paymentRedirectURI
        );
    }

    /**
     * For a transaction model dissolution, recording the account payment removes the costs from the transaction,
     * so closing it no longer requires payment and files the dissolution.
     */
    public async payByAccount(
        req: Request,
        dissolution: DissolutionGetResponse,
        dissolutionSession: DissolutionSession,
        accountNumber: string
    ): Promise<void> {
        const transactionId: Optional<string> = dissolution.transaction_id;

        if (!transactionId) {
            return this.dissolutionService.addPayByAccountPaymentData(dissolutionSession, accountNumber);
        }

        await this.dissolutionService.addTransactionPayByAccountPaymentData(
            req,
            dissolution.company_number,
            transactionId,
            accountNumber
        );

        await this.closeAccountPaidTransaction(this.getToken(req), transactionId);
    }

    private async closeAccountPaidTransaction(token: string, transactionId: string): Promise<void> {
        const paymentSessionUrl: Optional<string> = await this.transactionService.closeTransaction(
            token,
            transactionId
        );

        if (paymentSessionUrl) {
            throw new Error(`Transaction ${transactionId} still requires payment after paying by account`);
        }
    }

    private getToken(req: Request): string {
        return this.sessionService.getAccessToken(req);
    }
}
