```text
Build a modern, production-ready Garage Workshop Management System as a responsive web application. The application should have a clean, premium UI with a dark/light mode, glassmorphism elements, smooth animations, modern cards, charts, and a professional dashboard. The application should be optimized for desktop, tablet, and mobile.

The application must include secure authentication with Role-Based Access Control (RBAC) using two user roles:

1. Master (Owner)
2. User (Employee)

After login, display only two modules:

• Job Card
• Expense Tracker

The User role should only be able to:
- Create Job Cards
- Update Job Card status
- Add expenses
- View only the expenses they created
- Edit/Delete only their own expenses (optional)

The User must NOT be able to:
- View dashboard
- View revenue
- View profit/loss
- View analytics
- View reports
- View other users' expenses
- Manage users
- Access system settings

The Master role should have complete access to all modules and analytics.

----------------------------------
MASTER DASHBOARD
----------------------------------

Create a beautiful dashboard displaying KPI cards for:

• Today's Revenue
• Today's Expenses
• Today's Profit
• Monthly Revenue
• Monthly Expenses
• Monthly Profit
• Open Job Cards
• Completed Jobs
• Pending Deliveries
• Total Customers

Include interactive charts using Recharts.

Charts should include:

• Revenue vs Expense Line Chart
• Monthly Profit Bar Chart
• Expense Category Pie Chart
• Daily Expense Trend
• Job Status Distribution
• Revenue Growth
• Monthly Job Cards
• Top Expense Categories
• Payment Method Distribution

Dashboard filters:

• Today
• This Week
• This Month
• This Year
• Custom Date Range

----------------------------------
JOB CARD MODULE
----------------------------------

Allow users to create and manage workshop jobs.

Fields:

Job Number (Auto Generated)
Date
Customer Name
Phone Number
Vehicle Number
Vehicle Model
Vehicle Brand
Vehicle Type
Odometer Reading
Complaint Description
Estimated Cost
Assigned Mechanic
Job Status
Expected Delivery Date
Notes
Photos (optional)

Job Status options:

Pending
Inspection
Waiting Parts
In Progress
Ready
Delivered
Cancelled

Each Job Card should support:

Labour Charges
Parts Charges
Additional Charges
Discount
GST
Final Invoice
Payment Status
Profit Calculation

Allow searching by:

Vehicle Number
Customer Name
Phone Number
Job Number

Include filters by:

Status
Mechanic
Date
Vehicle Brand

----------------------------------
EXPENSE TRACKER
----------------------------------

Users can create expenses.

Expense form:

Expense Date
Category
Description
Vendor Name
Amount
Payment Method
Bill Upload
Notes

Expense Categories:

Engine Oil
Lubricants
Spare Parts
Diesel
Petrol
Tools
Electricity
Water
Rent
Internet
Salary
Workshop Maintenance
Equipment
Cleaning
Miscellaneous

Store uploaded bills in cloud storage.

Expense Table should support:

Search
Sorting
Pagination
Date Filters
Category Filters
Employee Filters (Master only)

----------------------------------
REVENUE MODULE
----------------------------------

Master can record workshop income.

Fields:

Invoice Number
Job Card
Customer
Invoice Amount
Received Amount
Balance
Payment Method
Invoice Date
GST
Discount

Payment Methods:

Cash
UPI
Card
Bank Transfer

Automatically calculate:

Revenue
Expenses
Gross Profit
Net Profit

----------------------------------
REPORTS
----------------------------------

Generate reports for:

Daily
Weekly
Monthly
Yearly
Custom Date

Export options:

PDF
Excel
CSV

----------------------------------
ANALYTICS
----------------------------------

Provide advanced analytics including:

Revenue Trends
Expense Trends
Profit Trends
Top Customers
Top Expense Categories
Mechanic Performance
Monthly Growth
Average Job Value
Revenue by Payment Method
Job Completion Rate

----------------------------------
CUSTOMER MANAGEMENT
----------------------------------

Store customer history.

Customer Profile includes:

Name
Phone
Vehicles
Previous Jobs
Total Revenue
Pending Payments
Notes

----------------------------------
NOTIFICATIONS
----------------------------------

Dashboard notifications for:

High Expenses
Pending Deliveries
Pending Payments
Low Profit
Overdue Jobs

----------------------------------
SEARCH
----------------------------------

Global Search should search:

Customers
Vehicle Numbers
Job Numbers
Expenses

----------------------------------
SETTINGS
----------------------------------

Master can manage:

Expense Categories
Workshop Information
Tax Settings
User Accounts
Backup Settings

----------------------------------
DATABASE
----------------------------------

Use Supabase PostgreSQL.

Tables:

users
customers
vehicles
job_cards
expenses
revenues
payments
notifications
audit_logs

Implement Row Level Security (RLS).

Master has full access.

Users can only access their own records.

----------------------------------
AUTHENTICATION
----------------------------------

Use Supabase Authentication.

Features:

Login
Logout
Password Reset
Session Persistence
Protected Routes
Role-Based Authorization

----------------------------------
TECH STACK
----------------------------------

Frontend:
- Next.js 15 (App Router)
- TypeScript
- Tailwind CSS
- shadcn/ui
- Lucide Icons
- React Hook Form
- Zod
- TanStack Table
- Recharts
- Framer Motion

Backend:
- Next.js Server Actions
- API Routes
- Prisma ORM
- Supabase PostgreSQL
- Supabase Storage

Deployment:

Frontend:
Vercel

Database:
Supabase Free Tier

Storage:
Supabase Storage

----------------------------------
UI/UX
----------------------------------

Design a premium SaaS-style interface inspired by Linear, Vercel, Stripe Dashboard, and Notion.

Requirements:

Responsive
Modern Sidebar
Top Navigation
Animated Cards
Dark & Light Mode
Glassmorphism
Smooth Page Transitions
Loading Skeletons
Toast Notifications
Breadcrumb Navigation
Confirmation Dialogs
Pagination
Empty States
Error States
Beautiful Data Tables
Fully Accessible Components

----------------------------------
ADDITIONAL FEATURES
----------------------------------

Implement:

Auto-generated Job Numbers
Auto Profit Calculation
Image Upload for Bills
Image Upload for Vehicles
Dashboard Widgets
Audit Logs
Role-based Sidebar
Activity Timeline
Recent Expenses Widget
Recent Jobs Widget
Keyboard Shortcuts
Progressive Web App (PWA)
Offline support for expense entry (sync when online)
CSV Import/Export
Automatic Database Seeding
Comprehensive Form Validation
Optimistic UI Updates
Secure API endpoints
Reusable component architecture
Production-ready folder structure
Clean, maintainable, scalable code following best practices.

The final application should be fully functional, production-ready, highly optimized, and use only free-tier services (Supabase Free Tier + Vercel Free Tier), with no paid dependencies.
```
