import "reflect-metadata";

import ApplicationLogger from "@companieshouse/structured-logging-node/lib/ApplicationLogger";
import { inject } from "inversify";
import { provide } from "inversify-binding-decorators";

import ApplicationStatus from "app/models/dto/applicationStatus.enum";
import DissolutionGetResponse from "app/models/dto/dissolutionGetResponse";
import PaymentMethod from "app/models/dto/paymentMethod.enum";
import PaymentSummary from "app/models/dto/paymentSummary";
import Optional from "app/models/optional";
import DissolutionSession from "app/models/session/dissolutionSession.model";
import DissolutionService from "app/services/dissolution/dissolution.service";
import PaymentService from "app/services/payment/payment.service";
import TransactionService from "app/services/transaction/transaction.service";
import { SEARCH_COMPANY_URI } from "app/paths";

/**
 * Encapsulates the payment steps that differ between legacy dissolutions (identified by their application reference)
 * and transaction model dissolutions (identified by their transaction id).
 */
@provide(PaymentJourneyService)
export default class PaymentJourneyService {
    public constructor(
        @inject(DissolutionService) private readonly dissolutionService: DissolutionService,
        @inject(PaymentService) private readonly paymentService: PaymentService,
        @inject(TransactionService) private readonly transactionService: TransactionService,
        @inject(ApplicationLogger) private readonly logger: ApplicationLogger
    ) {}

    public async getPaymentSummary(dissolution: DissolutionGetResponse): Promise<PaymentSummary> {
        if (dissolution.transaction_id) {
            return this.dissolutionService.getTransactionDissolutionPaymentSummary(
                dissolution.company_number,
                dissolution.company_name
            );
        }

        return this.dissolutionService.getDissolutionPaymentSummary(dissolution.application_reference);
    }

    /*
     * Users can navigate to the payment screens after completing a payment (payment in other tab, going back etc),
     * this method reconciles the session with the dissolution and transaction payment states.
     * If the dissolution has already been paid for, the user is redirected to the search company page.
     * Otherwise, the session is left untouched and the user can continue with the payment journey.
     * A user has paid for a legacy dissolution if the dissolution is marked as PAID.
     * A user has paid for a transaction model dissolution if the transaction is closed.
     * This also handles the edge case where the user has made an account payment but the
     * transaction is not closed (closing failed after the payment was recorded), when this happens the service will
     * attempt to close the transaction and complete the account payment so the dissolution application is filed.
     */
    public async reconcilePaymentState(token: string, dissolution: DissolutionGetResponse): Promise<Optional<string>> {
        const transactionId: Optional<string> = dissolution.transaction_id;

        let isPaid: boolean;
        if (transactionId) {
            isPaid = await this.transactionService.isTransactionPaid(token, transactionId);
        } else {
            isPaid = dissolution.application_status === ApplicationStatus.PAID;
        }

        // Legacy dissolution
        // check if the dissolution is already paid for and redirect to refresh user session.
        if (!transactionId) {
            return isPaid ? SEARCH_COMPANY_URI : undefined;
        }

        // Transaction model dissolution
        // User has paid, transaction is already closed, refresh user session.
        if (isPaid) {
            return SEARCH_COMPANY_URI;
        }

        // User has made an account payment but the transaction is not closed (closing failed after the payment was recorded)
        if (dissolution.payment_method == PaymentMethod.ACCOUNT) {
            this.logger.info(
                `Account payment for transaction ${transactionId} that was not closed, attempting to reconcile transaction state`
            );
            await this.closeAccountPaidTransaction(token, transactionId);
            return SEARCH_COMPANY_URI;
        }

        // User has not paid yet, continue with the payment journey.
        return undefined;
    }

    /**
     * Starts a card payment session and returns its URL. Returns undefined for a transaction model dissolution
     * whose transaction no longer requires payment (closing it has filed the dissolution).
     */
    public async startCardPayment(
        token: string,
        dissolution: DissolutionGetResponse,
        paymentStateUUID: string,
        paymentRedirectURI: string
    ): Promise<Optional<string>> {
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
     * When a transaction is created for a dissolution filing, a costs resource link is added (patched after the fact).
     * This costs resource is the indicator to the transaction model that the filing requires payment.
     * The transaction model owns the payment journey (and it's associated payment data), however, account payments are
     * not supported.
     *
     * To work around this, the dissolution service is responsible for recording the account payment information.
     * Additionally, when a user pays by account, the costs are removed from the transaction to allow the transaction to be closed.
     * Without closing the transaction, the dissolution cannot be filed.
     */
    public async payByAccount(
        token: string,
        dissolution: DissolutionGetResponse,
        dissolutionSession: DissolutionSession,
        accountNumber: string
    ): Promise<void> {
        const transactionId: Optional<string> = dissolution.transaction_id;

        if (!transactionId) {
            return this.dissolutionService.addPayByAccountPaymentData(dissolutionSession, accountNumber);
        }

        await this.dissolutionService.addTransactionPayByAccountPaymentData(
            token,
            dissolution.company_number,
            transactionId,
            accountNumber
        );

        await this.closeAccountPaidTransaction(token, transactionId);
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
}
