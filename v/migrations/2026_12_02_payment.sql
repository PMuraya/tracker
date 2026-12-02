#
# Pay interns for finished assignments.
#
# The process: an intern captures an assignment with its fee (amount) and
# ticks it finished (end_date); a supervisor pays each intern, in full, for
# all such assignments not yet paid; each settled assignment then refers to
# that payment, so only unpaid work is due next time. The intern paid for an
# assignment is the intern of its root, through workplan.
#
# Run it on a tracker database, e.g.,
#   mysql tracker_current < 2026_12_02_payment.sql
# It may be run again: each change is made only if it is missing.
#

#
# 1. Supervisors, who mark assignments as paid, e.g., Peter Muraya
set @sql = if(
    exists (select 1 from information_schema.columns
        where table_schema = database() and table_name = 'intern' and column_name = 'is_supervisor'),
    'select 1',
    'alter table intern add column is_supervisor tinyint(1) not null default 0
        comment ''1 for a supervisor, who marks assignments as paid'''
);
prepare statement from @sql;
execute statement;
deallocate prepare statement;

#
# 2. The agreed fee of an assignment, e.g., 250 for "redraw tracker class
#    model ...". Its values are kept; only its meaning is made clear
alter table assignment
    modify amount int default null
    comment 'The agreed fee, in KSh, for a paid assignment; empty if it is not paid';

#
# 3. A payment: the total paid, in full, to one intern at one time, e.g.,
#    750 to Joy on 2026-12-02 10:15, for all her finished, unpaid assignments
create table if not exists payment (
    payment int not null auto_increment,
    intern int not null comment 'The intern paid',
    amount int not null comment 'The total paid, in KSh',
    date datetime not null default current_timestamp comment 'When it was paid',
    primary key (payment),
    #
    # The mutall identifier: one payment per intern at a time
    unique key id (intern, date),
    constraint payment_intern foreign key (intern) references intern (intern)
        on delete restrict on update restrict
) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_0900_ai_ci
comment='Payments made in full to interns for their finished assignments';

#
# 4. The payment that settled an assignment; empty while it is unpaid
set @sql = if(
    exists (select 1 from information_schema.columns
        where table_schema = database() and table_name = 'assignment' and column_name = 'payment'),
    'select 1',
    'alter table assignment
        add column payment int default null
            comment ''The payment that settled this assignment; empty while unpaid'',
        add constraint assignment_payment foreign key (payment) references payment (payment)
            on delete restrict on update restrict'
);
prepare statement from @sql;
execute statement;
deallocate prepare statement;

#
# 5. What is due: every assignment with a fee, finished and not yet paid,
#    with the intern of its root, e.g., "Uphill Venture | 500 | Joe"
create or replace view payment_due as
with recursive lineage (assignment, root) as (
    #
    # A root is its own root...
    select assignment, assignment
    from assignment
    where parent is null
    union all
    #
    # ...and a child has its parent's root
    select child.assignment, lineage.root
    from assignment as child
        join lineage on child.parent = lineage.assignment
)
select
    assignment.assignment,
    assignment.name,
    assignment.amount,
    assignment.end_date,
    intern.intern,
    intern.name as intern_name
from
    assignment
    join lineage on lineage.assignment = assignment.assignment
    left join workplan on workplan.assignment = lineage.root
    left join intern on intern.intern = workplan.intern
where
    assignment.amount > 0
    and assignment.end_date <> '9999-12-31'
    and assignment.payment is null;

#
# The supervisor, set separately on each database, e.g.,
#   update intern set is_supervisor = 1 where name = 'Peter Muraya';
#
# Undo (not run):
#   drop view payment_due;
#   alter table assignment drop foreign key assignment_payment, drop column payment;
#   drop table payment;
#   alter table intern drop column is_supervisor;
