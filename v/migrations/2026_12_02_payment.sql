#
# Record paid assignments: the agreed fee stays on the assignment, and each
# payment made to an intern is a row of the new payment table.
#
# Why: some assignments are paid. The intern to be paid is the intern of the
# assignment's root (linked through workplan), and each payment records the
# intern it was paid to, so the record stays true if that link changes later.
#
# Run it on a tracker database, e.g.,
#   mysql tracker_current < 2026_12_02_payment.sql
# It may be run again: the table is created only if it does not exist.
#

#
# The agreed fee, e.g., 250 for "redraw tracker class model ...". Its values are
# kept; only its meaning (comment) is made clear.
alter table assignment
    modify amount int default null
    comment 'The agreed fee, in KSh, for a paid assignment; empty if it is not paid';

#
# One row per payment made, e.g., 200 paid to Joy on 2026-12-02 for
# assignment 627.
create table if not exists payment (
    payment int not null auto_increment,
    assignment int not null comment 'The assignment being paid for',
    intern int not null comment 'The intern paid, normally the intern of the assignment''s root',
    amount int not null comment 'KSh paid',
    date date not null default (curdate()) comment 'When it was paid',
    primary key (payment),
    #
    # The mutall identifier: one payment per assignment, intern and day
    unique key id (assignment, intern, date),
    key intern (intern),
    constraint payment_assignment foreign key (assignment) references assignment (assignment)
        on delete restrict on update restrict,
    constraint payment_intern foreign key (intern) references intern (intern)
        on delete restrict on update restrict
) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_0900_ai_ci
comment='Payments made to interns for paid assignments';

#
# Undo (not run):
#   drop table payment;
#   alter table assignment modify amount int default null
#       comment 'The amount depending on the presentation type. for post graduates';
