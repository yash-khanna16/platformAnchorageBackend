export const AverageMealsBoughtPerDay = `
WITH date_range AS (
    SELECT
        DATE_TRUNC('month', TO_DATE($1 || '-' || $2 || '-01', 'YYYY-MM-DD')) AS start_date,
        CASE
            WHEN $1::INTEGER = EXTRACT(YEAR FROM CURRENT_DATE) AND $2::INTEGER = EXTRACT(MONTH FROM CURRENT_DATE) THEN CURRENT_DATE
            ELSE (DATE_TRUNC('month', TO_DATE($1 || '-' || $2 || '-01', 'YYYY-MM-DD')) + INTERVAL '1 month' - INTERVAL '1 day')
        END AS end_date
),
all_dates AS (
    SELECT
        generate_series(
            (SELECT start_date FROM date_range),
            (SELECT end_date FROM date_range),
            INTERVAL '1 day'
        )::date AS date
)
SELECT
    ad.date AS booking_date,
    COALESCE(SUM(COALESCE(m.lunch_veg, 0) + COALESCE(m.lunch_nonveg, 0) + COALESCE(m.dinner_veg, 0) + COALESCE(m.dinner_nonveg, 0)), 0) AS average_meals_per_day
FROM
    all_dates ad
LEFT JOIN
    public.meals m ON m.date = ad.date
GROUP BY
    ad.date
ORDER BY
    ad.date;


`;

export const AverageBreakfastBoughtPerDay = `
WITH date_range AS (
    SELECT
        DATE_TRUNC('month', TO_DATE($1 || '-' || $2 || '-01', 'YYYY-MM-DD')) AS start_date,
        CASE
            WHEN $1::INTEGER = EXTRACT(YEAR FROM CURRENT_DATE) AND $2::INTEGER = EXTRACT(MONTH FROM CURRENT_DATE) THEN CURRENT_DATE
            ELSE (DATE_TRUNC('month', TO_DATE($1 || '-' || $2 || '-01', 'YYYY-MM-DD')) + INTERVAL '1 month' - INTERVAL '1 day')
        END AS end_date
),
all_dates AS (
    SELECT
        generate_series(
            (SELECT start_date FROM date_range),
            (SELECT end_date FROM date_range),
            INTERVAL '1 day'
        )::date AS date
)
SELECT
    ad.date AS booking_date,
    COALESCE(SUM(COALESCE(m.breakfast_veg, 0) + COALESCE(m.breakfast_nonveg, 0)), 0) AS average_breakfasts_per_day
FROM
    all_dates ad
LEFT JOIN
    public.meals m ON m.date = ad.date
GROUP BY
    ad.date
ORDER BY
    ad.date;

`;

export const AverageMealsBoughtPerQuarter = `
WITH date_range AS (
    SELECT
        DATE_TRUNC('quarter', TO_DATE($1 || '-' || ((($2 - 1) * 3 + 1)) || '-01', 'YYYY-MM-DD')) AS start_date,
        CASE
            WHEN $1::INTEGER = EXTRACT(YEAR FROM CURRENT_DATE) AND $2::INTEGER = EXTRACT(QUARTER FROM CURRENT_DATE) THEN CURRENT_DATE
            ELSE (DATE_TRUNC('quarter', TO_DATE($1 || '-' || ((($2 - 1) * 3 + 1)) || '-01', 'YYYY-MM-DD')) + INTERVAL '3 months' - INTERVAL '1 day')
        END AS end_date
),
all_dates AS (
    SELECT
        generate_series(
            (SELECT start_date FROM date_range),
            (SELECT end_date FROM date_range),
            INTERVAL '1 day'
        )::date AS date
)
SELECT
    ad.date AS booking_date,
    COALESCE(SUM(COALESCE(m.lunch_veg, 0) + COALESCE(m.lunch_nonveg, 0) + COALESCE(m.dinner_veg, 0) + COALESCE(m.dinner_nonveg, 0)), 0) AS average_meals_per_day
FROM
    all_dates ad
LEFT JOIN
    public.meals m ON m.date = ad.date
GROUP BY
    ad.date
ORDER BY
    ad.date;


`;

export const AverageBreakfastBoughtPerQuarter = `
WITH date_range AS (
    SELECT
        DATE_TRUNC('quarter', TO_DATE($1 || '-' || ((($2 - 1) * 3 + 1)) || '-01', 'YYYY-MM-DD')) AS start_date,
        CASE
            WHEN $1::INTEGER = EXTRACT(YEAR FROM CURRENT_DATE) AND $2::INTEGER = EXTRACT(QUARTER FROM CURRENT_DATE) THEN CURRENT_DATE
            ELSE (DATE_TRUNC('quarter', TO_DATE($1 || '-' || ((($2 - 1) * 3 + 1)) || '-01', 'YYYY-MM-DD')) + INTERVAL '3 months' - INTERVAL '1 day')
        END AS end_date
),
all_dates AS (
    SELECT
        generate_series(
            (SELECT start_date FROM date_range),
            (SELECT end_date FROM date_range),
            INTERVAL '1 day'
        )::date AS date
)
SELECT
    ad.date AS booking_date,
    COALESCE(SUM(COALESCE(m.breakfast_veg, 0) + COALESCE(m.breakfast_nonveg, 0)), 0) AS average_breakfasts_per_day
FROM
    all_dates ad
LEFT JOIN
    public.meals m ON m.date = ad.date
GROUP BY
    ad.date
ORDER BY
    ad.date;

`;

export const AverageMealsBoughtPerYear = `
WITH date_range AS (
    SELECT
        DATE_TRUNC('year', TO_DATE($1 || '-01-01', 'YYYY-MM-DD')) AS start_date,
        CASE
            WHEN $1::INTEGER = EXTRACT(YEAR FROM CURRENT_DATE) THEN CURRENT_DATE
            ELSE (DATE_TRUNC('year', TO_DATE($1 || '-01-01', 'YYYY-MM-DD')) + INTERVAL '1 year' - INTERVAL '1 day')
        END AS end_date
),
all_dates AS (
    SELECT
        generate_series(
            (SELECT start_date FROM date_range),
            (SELECT end_date FROM date_range),
            INTERVAL '1 day'
        )::date AS date
)
SELECT
    ad.date AS booking_date,
    COALESCE(SUM(COALESCE(m.lunch_veg, 0) + COALESCE(m.lunch_nonveg, 0) + COALESCE(m.dinner_veg, 0) + COALESCE(m.dinner_nonveg, 0)), 0) AS average_meals_per_day
FROM
    all_dates ad
LEFT JOIN
    public.meals m ON m.date = ad.date
GROUP BY
    ad.date
ORDER BY
    ad.date;
`;
export const AverageBreakfastBoughtPerYear = `
WITH date_range AS (
    SELECT
        DATE_TRUNC('year', TO_DATE($1 || '-01-01', 'YYYY-MM-DD')) AS start_date,
        CASE
            WHEN $1::INTEGER = EXTRACT(YEAR FROM CURRENT_DATE) THEN CURRENT_DATE
            ELSE (DATE_TRUNC('year', TO_DATE($1 || '-01-01', 'YYYY-MM-DD')) + INTERVAL '1 year' - INTERVAL '1 day')
        END AS end_date
),
all_dates AS (
    SELECT
        generate_series(
            (SELECT start_date FROM date_range),
            (SELECT end_date FROM date_range),
            INTERVAL '1 day'
        )::date AS date
)
SELECT
    ad.date AS booking_date,
    COALESCE(SUM(COALESCE(m.breakfast_veg, 0) + COALESCE(m.breakfast_nonveg, 0)), 0) AS average_breakfasts_per_day
FROM
    all_dates ad
LEFT JOIN
    public.meals m ON m.date = ad.date
GROUP BY
    ad.date
ORDER BY
    ad.date;
`;

export const fetchTotalProfitPerDayQuery = `
WITH date_series AS (
    SELECT 
        generate_series(
            -- Start date: First day of the month
            date_trunc('month', to_timestamp($1 || '-' || $2 || '-01', 'YYYY-MM-DD'))::date, 
            -- End date: Minimum of last day of the month or current date
            LEAST(
                date_trunc('month', to_timestamp($1 || '-' || $2 || '-01', 'YYYY-MM-DD'))::date + INTERVAL '1 month' - INTERVAL '1 day',
                CURRENT_DATE
            ), 
            '1 day'
        ) AS order_date
),

order_profits AS (
    SELECT
        orders.order_id,
        DATE(to_timestamp(orders.created_at::bigint / 1000))::date AS order_date,
        COALESCE(SUM((order_details.price - order_details.base_price) * order_details.qty), 0)
            - COALESCE(orders.discount, 0)
            -- Platform fee is pure margin (no cost of goods), so it counts as
            -- profit too. Read from the amount actually charged on the order
            -- (frozen at order time) rather than today's rate, so historical
            -- profit doesn't get silently reinterpreted after a fee change.
            -- GST is a pass-through tax, not profit, so it's deliberately
            -- excluded here.
            + COALESCE(orders.platform_fee, 0) AS total_profit
    FROM
        orders
    LEFT JOIN
        order_details ON orders.order_id = order_details.order_id
    GROUP BY
        orders.order_id, order_date, orders.platform_fee
)
SELECT 
    ds.order_date,
    COALESCE(SUM(op.total_profit), 0) AS total_profit
FROM 
    date_series ds
LEFT JOIN 
    order_profits op ON ds.order_date = op.order_date
GROUP BY 
    ds.order_date
ORDER BY 
    ds.order_date;
`;





export const fetchTotalProfitPerDayQueryForQuarter = `
WITH date_series AS (
    SELECT 
        generate_series(
            -- Start date: First day of the quarter
            CASE 
                WHEN $2 = 1 THEN date_trunc('quarter', to_timestamp($1 || '-01-01', 'YYYY-MM-DD')) -- Q1: Jan - Mar
                WHEN $2 = 2 THEN date_trunc('quarter', to_timestamp($1 || '-04-01', 'YYYY-MM-DD')) -- Q2: Apr - Jun
                WHEN $2 = 3 THEN date_trunc('quarter', to_timestamp($1 || '-07-01', 'YYYY-MM-DD')) -- Q3: Jul - Sep
                WHEN $2 = 4 THEN date_trunc('quarter', to_timestamp($1 || '-10-01', 'YYYY-MM-DD')) -- Q4: Oct - Dec
            END::date, 
            -- End date: Minimum of the last day of the quarter or current date
            LEAST(
                CASE 
                    WHEN $2 = 1 THEN date_trunc('quarter', to_timestamp($1 || '-01-01', 'YYYY-MM-DD')) + INTERVAL '3 months - 1 day' -- End of Q1
                    WHEN $2 = 2 THEN date_trunc('quarter', to_timestamp($1 || '-04-01', 'YYYY-MM-DD')) + INTERVAL '3 months - 1 day' -- End of Q2
                    WHEN $2 = 3 THEN date_trunc('quarter', to_timestamp($1 || '-07-01', 'YYYY-MM-DD')) + INTERVAL '3 months - 1 day' -- End of Q3
                    WHEN $2 = 4 THEN date_trunc('quarter', to_timestamp($1 || '-10-01', 'YYYY-MM-DD')) + INTERVAL '3 months - 1 day' -- End of Q4
                END,
                CURRENT_DATE
            ), 
            '1 day'
        ) AS order_date
),
order_profits AS (
    SELECT
        orders.order_id,
        DATE(to_timestamp(orders.created_at::bigint / 1000))::date AS order_date,
        COALESCE(SUM((order_details.price - order_details.base_price) * order_details.qty), 0)
            - COALESCE(orders.discount, 0)
            -- Platform fee is pure margin (no cost of goods), so it counts as
            -- profit too. Read from the amount actually charged on the order
            -- (frozen at order time) rather than today's rate, so historical
            -- profit doesn't get silently reinterpreted after a fee change.
            -- GST is a pass-through tax, not profit, so it's deliberately
            -- excluded here.
            + COALESCE(orders.platform_fee, 0) AS total_profit
    FROM
        orders
    LEFT JOIN
        order_details ON orders.order_id = order_details.order_id
    GROUP BY
        orders.order_id, order_date, orders.platform_fee
)
SELECT 
    ds.order_date,
    COALESCE(SUM(op.total_profit), 0) AS total_profit
FROM 
    date_series ds
LEFT JOIN 
    order_profits op ON ds.order_date = op.order_date
GROUP BY 
    ds.order_date
ORDER BY 
    ds.order_date;
`;





export const fetchTotalProfitPerDayQueryForYear = `
WITH date_series AS (
    SELECT 
        generate_series(
            -- Start date: First day of the year
            to_date($1 || '-01-01', 'YYYY-MM-DD'), 
            -- End date: Minimum of the last day of the year or the current date
            LEAST(
                to_date($1 || '-12-31', 'YYYY-MM-DD'),
                CURRENT_DATE
            ), 
            '1 day'
        ) AS order_date
),
order_profits AS (
    SELECT
        orders.order_id,
        DATE(to_timestamp(orders.created_at::bigint / 1000))::date AS order_date,
        COALESCE(SUM((order_details.price - order_details.base_price) * order_details.qty), 0)
            - COALESCE(orders.discount, 0)
            -- Platform fee is pure margin (no cost of goods), so it counts as
            -- profit too. Read from the amount actually charged on the order
            -- (frozen at order time) rather than today's rate, so historical
            -- profit doesn't get silently reinterpreted after a fee change.
            -- GST is a pass-through tax, not profit, so it's deliberately
            -- excluded here.
            + COALESCE(orders.platform_fee, 0) AS total_profit
    FROM
        orders
    LEFT JOIN
        order_details ON orders.order_id = order_details.order_id
    GROUP BY
        orders.order_id, order_date, orders.platform_fee
)
SELECT 
    ds.order_date,
    COALESCE(SUM(op.total_profit), 0) AS total_profit
FROM 
    date_series ds
LEFT JOIN 
    order_profits op ON ds.order_date = op.order_date
GROUP BY 
    ds.order_date
ORDER BY 
    ds.order_date;
`;






