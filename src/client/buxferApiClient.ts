import axios, { AxiosInstance, AxiosRequestConfig } from "axios";
import {
  getTransactionsDateRange,
  preprocessBuxferTransactions as processBuxferTransactions,
} from "./transactionUtils";
import {
  BuxferTransaction,
  ProcessedTransactions,
  BuxferAccount,
  BuxferLoan,
  BuxferTag,
  BuxferBudget,
  BuxferReminder,
  BuxferGroup,
  BuxferContact,
  GetTransactionsQueryParameters,
  AddTransactionsResponse,
} from "../interface";

interface BuxferResponseBase {
  status: string;
}

interface LoginResponseData extends BuxferResponseBase {
  token: string;
}

interface GetTransactionsResponseData extends BuxferResponseBase {
  numTransactions: number;
  transactions: BuxferTransaction[];
}

interface GetAccountsResponseData extends BuxferResponseBase {
  accounts: BuxferAccount[];
}

interface GetLoansResponseData extends BuxferResponseBase {
  loans: BuxferLoan[];
}

interface GetTagsResponseData extends BuxferResponseBase {
  tags: BuxferTag[];
}

interface GetBudgetsResponseData extends BuxferResponseBase {
  budgets: BuxferBudget[];
}

interface GetRemindersResponseData extends BuxferResponseBase {
  reminders: BuxferReminder[];
}

interface GetGroupsResponseData extends BuxferResponseBase {
  groups: BuxferGroup[];
}

interface GetContactsResponseData extends BuxferResponseBase {
  contacts: BuxferContact[];
}

interface BuxferResponseContainer {
  response: any;
  // LoginResponseData | GetTransactionsResponseData | BuxferTransaction | GetAccountsResponseData |
  // GetLoansResponseData | GetTagsResponseData | GetBudgetsResponseData | GetRemindersResponseData | GetGroupsResponseData | GetContactsResponseData;
}

// Strips read-only/GET-only fields, keeping only what transaction_edit accepts
function toEditPayload(tx: BuxferTransaction): Partial<BuxferTransaction> {
  return {
    id: tx.id,
    description: tx.description,
    amount: tx.amount,
    accountId: tx.accountId,
    fromAccountId: tx.fromAccountId,
    toAccountId: tx.toAccountId,
    date: tx.date,
    tags: tx.tags,
    type: tx.type,
    status: tx.status,
    payers: tx.payers,
    sharers: tx.sharers,
    isEvenSplit: tx.isEvenSplit,
    loanedBy: tx.loanedBy,
    borrowedBy: tx.borrowedBy,
    paidBy: tx.paidBy,
    paidFor: tx.paidFor,
  };
}

export class BuxferPagingError extends Error {
  constructor(
    public expected: number,
    public received: number,
    public claimed?: number,
  ) {
    super(
      claimed === undefined
        ? `Buxfer transactions paging mismatch: expected ${expected} transactions, received ${received}`
        : `Buxfer transactions paging mismatch: expected ${expected} transactions, received a page claiming ${claimed}`,
    );
    this.name = "BuxferPagingError";
  }
}

export class BuxferApiClient {
  private authToken: string | null = null;
  private authTokenCreation: Date | null = null;
  private readonly authTokenExpirationDurationMinutes = 30;

  private readonly batchSize = 20; // Class variable for bulk size
  private readonly baseUrl = "https://www.buxfer.com/api";

  constructor(
    private readonly email: string,
    private readonly password: string,
    private readonly http: AxiosInstance = axios,
  ) {}

  public async login(): Promise<void> {
    try {
      const response = await this.makeApiRequest<LoginResponseData>(
        "login",
        "POST",
        { email: this.email, password: this.password },
      );
      this.authToken = response.token;
      this.authTokenCreation = new Date();
      this.log(`Buxfer login successful.`, "info");
    } catch (error: unknown) {
      if (error instanceof Error) {
        this.log(`Error during login: ${error.message}`, "error");
      } else {
        this.log("Unknown error occurred", "error");
      }
      throw error;
    }
  }

  private log(msg: string, level: "info" | "error") {
    switch (level) {
      case "info":
        // console.log(msg) todo - configure per verbosity level
        break;
      case "error":
        console.error(msg);
    }
  }

  private isTokenExpired(): boolean {
    if (this.authTokenCreation == null) {
      return true;
    }
    const nowDate = new Date();
    const timeDifferenceInMilliseconds = Math.abs(
      nowDate.getTime() - this.authTokenCreation.getTime(),
    );
    const timeDifferenceInMinutes = timeDifferenceInMilliseconds / (1000 * 60); // Convert milliseconds to minutes

    return timeDifferenceInMinutes > this.authTokenExpirationDurationMinutes;
  }

  private async refreshToken(endpoint: string) {
    if (
      endpoint != "login" &&
      (this.authToken == null || this.isTokenExpired())
    ) {
      // makeApiRequest method is also serving the login request so we avoid the deadlock by checking the endpoint...
      await this.login();
    }
  }

  private async makeApiRequest<T>(
    endpoint: string,
    method: "GET" | "POST",
    data?: Object,
    params?: Record<string, any>,
  ): Promise<T> {
    await this.refreshToken(endpoint);

    const config: AxiosRequestConfig = {
      url: `${this.baseUrl}/${endpoint}`,
      method,
      headers: {
        Authorization: `Bearer ${this.authToken}`,
        "Content-Type": method === "POST" ? "application/json" : undefined,
      },
      params: {
        ...params,
        token: this.authToken,
      },
      data: method === "POST" ? JSON.stringify(data) : undefined,
    };

    this.log(JSON.stringify(config), "info");
    try {
      let response = (
        await this.http.request<BuxferResponseContainer>(config)
      ).data;
      return response.response;
    } catch (error) {
      if (error instanceof Error) {
        this.log(
          `Error making ${method} API request: ${error.message}`,
          "error",
        );
      } else {
        this.log("Unknown error occurred", "error");
      }
      throw error;
    }
  }

  /**
   * Send deduplicated and batched transactions in multiple POST requests in parallel
   * @param scrappedTransactions List of Buxfer transactions to be added, typically from a web scraping application
   * @returns AddTransactionsResponse response object summary
   */
  public async addTransactions(
    scrappedTransactions: BuxferTransaction[],
  ): Promise<AddTransactionsResponse> {
    return await this.deduplicateAddTransactionBulks(scrappedTransactions);
  }

  private async deduplicateAddTransactionBulks(
    scrappedTransactions: BuxferTransaction[],
  ): Promise<AddTransactionsResponse> {
    // Resolve transaction date range
    const [startDate, endDate] = getTransactionsDateRange(scrappedTransactions);

    // Get existing db transactions within the date range
    const params: GetTransactionsQueryParameters =
      new GetTransactionsQueryParameters();
    params.startDate = startDate;
    params.endDate = endDate;
    const dbTransactions: BuxferTransaction[] =
      await this.getTransactions(params);

    // Deduplicate transactions
    const processedTransactions: ProcessedTransactions =
      processBuxferTransactions(scrappedTransactions, dbTransactions, true);
    const response = await this.addTransactionBulks(
      processedTransactions.deduplicatedTransactions,
    );
    response.duplicatedTransactionIds =
      processedTransactions.duplicatedTransactions.map((trx) =>
        trx.id ? trx.id.toString() : "",
      );
    response.ignoredTransactionIds =
      processedTransactions.futureTransactions.map((trx) =>
        trx.id ? trx.id.toString() : "",
      );
    return response;
  }

  private async addTransactionBulks(
    bodies: BuxferTransaction[],
  ): Promise<AddTransactionsResponse> {
    // Split the bodies array into chunks of bulkSize
    let batchIndex = 0;
    const responseContainer: AddTransactionsResponse = {
      addedTransactionIds: [],
      duplicatedTransactionIds: [],
      ignoredTransactionIds: [],
      transactionBatchSize: this.batchSize,
      successfulBatches: 0,
      failedBatches: 0,
    };
    for (let i = 0; i < bodies.length; i += this.batchSize) {
      const batch = bodies.slice(i, i + this.batchSize);

      // Map each body in the current batch to a POST request promise
      const promises = batch.map((body) =>
        this.makeApiRequest<BuxferTransaction>("transaction_add", "POST", body),
      );

      // Wait for all POST requests in the current batch to complete
      await Promise.all(promises)
        .then((responses) => {
          this.log(
            `Batch ${batchIndex} completed: ${responses.length} transactions updated`,
            "info",
          );
          responseContainer.successfulBatches++;
          responses.forEach((trx) => {
            if (trx.id) {
              // Returned transactions from Buxfer should include ID's
              responseContainer.addedTransactionIds.push(trx.id.toString());
            }
          });
        })
        .catch((error) => {
          this.log(`Error with batch: ${batchIndex} - ${error}`, "error");
          responseContainer.failedBatches++;
        });
      batchIndex++;
    }
    return responseContainer;
  }

  /**
   * Send updated transactions in batched parallel POST requests to transaction_edit.
   * Each transaction must have an id field set.
   * @param bodies List of Buxfer transactions to be edited
   * @returns AddTransactionsResponse summary (addedTransactionIds holds edited IDs)
   */
  public async editTransactionBulks(
    bodies: BuxferTransaction[],
  ): Promise<AddTransactionsResponse> {
    let batchIndex = 0;
    const responseContainer: AddTransactionsResponse = {
      addedTransactionIds: [],
      duplicatedTransactionIds: [],
      ignoredTransactionIds: [],
      transactionBatchSize: this.batchSize,
      successfulBatches: 0,
      failedBatches: 0,
    };
    for (let i = 0; i < bodies.length; i += this.batchSize) {
      const batch = bodies.slice(i, i + this.batchSize);

      const promises = batch.map((body) =>
        this.makeApiRequest<BuxferTransaction>("transaction_edit", "POST", toEditPayload(body)),
      );

      await Promise.all(promises)
        .then((responses) => {
          this.log(
            `Edit batch ${batchIndex} completed: ${responses.length} transactions updated`,
            "info",
          );
          responseContainer.successfulBatches++;
          responses.forEach((trx) => {
            if (trx.id) {
              responseContainer.addedTransactionIds.push(trx.id.toString());
            }
          });
        })
        .catch((error) => {
          this.log(`Error with edit batch: ${batchIndex} - ${error}`, "error");
          responseContainer.failedBatches++;
        });
      batchIndex++;
    }
    return responseContainer;
  }

  /**
   * Each call to this method removes a single transaction ID from Buxfer DB
   * @param transactionId transaction ID to be deleted
   * @returns empty object
   */
  async deleteTransaction(transactionId: string): Promise<Object> {
    return await this.makeApiRequest<Object>(
      "transaction_delete",
      "POST",
      { id: transactionId },
      undefined,
    );
  }

  /**
   * Each call to this method returns at most 100 transactions matching the specified criteria.
   * If there are more that 100 results, you can specify increasing values of the page parameter to page through the results.
   * @param queryParams Optional api query params for filtering the fetched transactions
   * @returns List of buxfer transactions
   */
  async getTransactions(
    queryParams?: Record<string, any>,
  ): Promise<BuxferTransaction[]> {
    let response = await this.makeApiRequest<GetTransactionsResponseData>(
      "transactions",
      "GET",
      undefined,
      queryParams,
    );
    return response.transactions;
  }

  private async getTransactionsPage(
    params: Record<string, any> | undefined,
    page: number,
  ): Promise<{ numTransactions: number; transactions: BuxferTransaction[] }> {
    const response = await this.makeApiRequest<GetTransactionsResponseData>(
      "transactions",
      "GET",
      undefined,
      { ...params, page },
    );
    return {
      numTransactions: Number(response.numTransactions),
      transactions: response.transactions,
    };
  }

  /**
   * Pages through every transaction matching the criteria (100 per request).
   * Deduplicates by id; if the collected count disagrees with the count Buxfer
   * reports, pulls once more, then throws BuxferPagingError.
   * @param queryParams Optional api query params, passed unchanged on every page
   * @returns All matching transactions
   */
  async getAllTransactions(
    queryParams?: Record<string, any>,
  ): Promise<BuxferTransaction[]> {
    let expected = 0;
    let claimed: number | undefined;
    let collected = new Map<number, BuxferTransaction>();
    for (let attempt = 0; attempt < 2; attempt++) {
      collected = new Map();
      claimed = undefined;
      let page = 1;
      do {
        const result = await this.getTransactionsPage(queryParams, page);
        const total = Number(result.numTransactions);
        if (page === 1) {
          expected = total;
        } else if (total !== expected) {
          // A transaction landed mid-pull; this attempt is unreliable.
          claimed = total;
          break;
        }
        if (result.transactions.length === 0) {
          break;
        }
        const before = collected.size;
        for (const trx of result.transactions) {
          if (!collected.has(trx.id as number)) {
            collected.set(trx.id as number, trx);
          }
        }
        if (collected.size === before) {
          break; // no progress: Buxfer is not honouring `page`
        }
        page++;
      } while (collected.size < expected);
      if (claimed === undefined && collected.size === expected) {
        return [...collected.values()];
      }
    }
    throw new BuxferPagingError(expected, collected.size, claimed);
  }

  /**
   *
   * @returns List of user accounts
   */
  async getAccounts(): Promise<BuxferAccount[]> {
    let response = await this.makeApiRequest<GetAccountsResponseData>(
      "accounts",
      "GET",
    );
    return response.accounts;
  }

  /**
   *
   * @returns list of user budgets
   */
  async getBudgets(): Promise<BuxferBudget[]> {
    let response = await this.makeApiRequest<GetBudgetsResponseData>(
      "budgets",
      "GET",
    );
    return response.budgets;
  }

  /**
   *
   * @returns List of user tags
   */
  async getTags(): Promise<BuxferTag[]> {
    let response = await this.makeApiRequest<GetTagsResponseData>(
      "tags",
      "GET",
    );
    return response.tags;
  }

  /**
   *
   * @returns List of user loans
   */
  async getLoans(): Promise<BuxferLoan[]> {
    let response = await this.makeApiRequest<GetLoansResponseData>(
      "loans",
      "GET",
    );
    return response.loans;
  }

  /**
   *
   * @returns List of user reminders
   */
  async getReminders(): Promise<BuxferReminder[]> {
    let response = await this.makeApiRequest<GetRemindersResponseData>(
      "reminders",
      "GET",
    );
    return response.reminders;
  }

  /**
   *
   * @returns List of user contacts
   */
  async getContacts(): Promise<BuxferContact[]> {
    let response = await this.makeApiRequest<GetContactsResponseData>(
      "contacts",
      "GET",
    );
    return response.contacts;
  }

  /**
   *
   * @returns List of user groups
   */
  async getGroups(): Promise<BuxferGroup[]> {
    let response = await this.makeApiRequest<GetGroupsResponseData>(
      "groups",
      "GET",
    );
    return response.groups;
  }
}
